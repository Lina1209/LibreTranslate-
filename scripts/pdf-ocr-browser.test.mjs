#!/usr/bin/env node
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright";

const baseUrl = "http://127.0.0.1:8080";
const server = spawn("npm", ["run", "dev"], {
  stdio: "ignore",
  env: { ...process.env, HOST: "0.0.0.0", PORT: "8080" },
});

let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // Vite is still starting.
    }
    await delay(1000);
  }
  if (!ready) throw new Error("Vite did not become ready for the PDF OCR browser test.");

  browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });

  // Build two genuine image-only PDF pages: one white page that is safe to
  // replace and one colored page that must remain untouched.
  const pngDataUrls = await page.evaluate(() => {
    const render = (background, text) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1224;
      canvas.height = 1584;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context is unavailable.");
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#111111";
      ctx.font = "bold 64px Arial";
      ctx.textBaseline = "top";
      ctx.fillText(text, 120, 240);
      return canvas.toDataURL("image/png");
    };
    return [
      render("#ffffff", "HELLO OCR TEST"),
      render("#c7e0ff", "COLOR OCR TEST"),
    ];
  });

  const pdf = await PDFDocument.create();
  for (const dataUrl of pngDataUrls) {
    const imageBytes = Buffer.from(dataUrl.split(",")[1], "base64");
    const image = await pdf.embedPng(imageBytes);
    const pdfPage = pdf.addPage([612, 792]);
    pdfPage.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  }
  const sourceBytes = await pdf.save();
  const sourceBase64 = Buffer.from(sourceBytes).toString("base64");

  const result = await page.evaluate(async (base64) => {
    const { recognizeScannedPdf, renderPdf, loadPdfFont, extractPdf } = await import("/src/lib/files/pdf.ts");
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const originalCopy = bytes.slice();
    const progress = [];
    const ocr = await recognizeScannedPdf(bytes, "en", (done, total) => progress.push([done, total]));
    const safeLines = ocr.pages.flat().filter((line) => line.safeToReplace === true);
    const unsafeLines = ocr.pages.flat().filter((line) => line.safeToReplace === false);
    const phrases = ocr.pages.flat().map((line) => line.key);
    const dictionary = new Map(safeLines.map((line) => [line.key, "BONJOUR TEST"]));
    const font = await loadPdfFont();
    const rendered = await renderPdf(bytes, {
      pages: ocr.pages,
      imageOnly: 2,
      phrases,
    }, dictionary, font);
    const output = await extractPdf(rendered.bytes);
    return {
      processedPages: ocr.processedPages,
      recognizedPages: ocr.recognizedPages,
      unsafeLines: ocr.unsafeLines,
      safeLines: safeLines.length,
      unsafeDetectedLines: unsafeLines.length,
      phrases,
      progress,
      outputPages: output.pages.length,
      outputPhrases: output.phrases,
      outputImageOnlyPages: output.imageOnly,
      originalBytesUnchanged: bytes.every((value, index) => value === originalCopy[index]),
      outputBytes: rendered.bytes.length,
      skipped: rendered.skipped,
    };
  }, sourceBase64);

  // Also verify the primary Russian OCR language pack, not only English.
  const russianDataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1224;
    canvas.height = 1584;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable for Russian OCR.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#111111";
    ctx.font = "bold 72px Arial";
    ctx.textBaseline = "top";
    ctx.fillText("ПРИВЕТ МИР", 120, 240);
    return canvas.toDataURL("image/png");
  });
  const russianPdf = await PDFDocument.create();
  const russianImage = await russianPdf.embedPng(Buffer.from(russianDataUrl.split(",")[1], "base64"));
  const russianPage = russianPdf.addPage([612, 792]);
  russianPage.drawImage(russianImage, { x: 0, y: 0, width: 612, height: 792 });
  const russianBase64 = Buffer.from(await russianPdf.save()).toString("base64");
  const russianResult = await page.evaluate(async (base64) => {
    const { recognizeScannedPdf } = await import("/src/lib/files/pdf.ts");
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const ocr = await recognizeScannedPdf(bytes, "ru");
    return {
      processedPages: ocr.processedPages,
      recognizedPages: ocr.recognizedPages,
      phrases: ocr.pages.flat().map((line) => line.key),
      safeLines: ocr.pages.flat().filter((line) => line.safeToReplace === true).length,
    };
  }, russianBase64);

  if (pageErrors.length) throw new Error("Browser page errors: " + pageErrors.join("; "));
  if (russianResult.processedPages !== 1 || russianResult.recognizedPages !== 1) {
    throw new Error("Russian OCR did not recognize the scanned page: " + JSON.stringify(russianResult));
  }
  if (!russianResult.phrases.some((phrase) => /привет/i.test(phrase))) {
    throw new Error("Russian OCR did not recover the Cyrillic test text: " + JSON.stringify(russianResult));
  }
  if (result.processedPages !== 2) throw new Error("Expected OCR to process both scanned pages: " + JSON.stringify(result));
  if (result.recognizedPages !== 2) throw new Error("Expected OCR text on both pages: " + JSON.stringify(result));
  if (result.safeLines < 1) throw new Error("White-page OCR text was not marked safe: " + JSON.stringify(result));
  if (result.unsafeDetectedLines < 1 || result.unsafeLines < 1) {
    throw new Error("Colored-page OCR text was not protected: " + JSON.stringify(result));
  }
  if (result.outputPages !== 2) throw new Error("PDF page count changed after translation: " + JSON.stringify(result));
  if (!result.outputPhrases.some((phrase) => phrase.includes("BONJOUR"))) {
    throw new Error("Translated text was not written into the output PDF: " + JSON.stringify(result));
  }
  if (result.outputImageOnlyPages < 1) {
    throw new Error("The colored source page should remain image-only and unchanged: " + JSON.stringify(result));
  }
  if (!result.originalBytesUnchanged) throw new Error("The original PDF bytes were modified.");
  if (result.outputBytes <= 0) throw new Error("The translated PDF is empty.");

  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
