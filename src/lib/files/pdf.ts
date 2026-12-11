import { phrase, shouldTranslate } from "@/lib/files/markup";
import { previewPathPrefix } from "@/lib/preview-path-prefix";

export type PdfLine = {
  x: number;
  y: number;
  width: number;
  size: number;
  key: string;
  safeToReplace?: boolean;
};

export type PdfExtract = {
  pages: PdfLine[][];
  imageOnly: number;
  phrases: string[];
};

type Glyph = {
  x: number;
  y: number;
  w: number;
  h: number;
  str: string;
  size: number;
  eol: boolean;
};

let fontkitReady: Promise<unknown> | null = null;

function loadFontkit(): Promise<unknown> {
  const scope = window as Window & { fontkit?: unknown };
  if (scope.fontkit) return Promise.resolve(scope.fontkit);
  fontkitReady ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js";
    script.async = true;
    script.onload = () => {
      if (scope.fontkit) resolve(scope.fontkit);
      else reject(new Error("Не удалось инициализировать модуль fontkit для PDF."));
    };
    script.onerror = () => reject(new Error("Не удалось загрузить fontkit для встраивания шрифта PDF."));
    document.head.appendChild(script);
  });
  return fontkitReady;
}

function prefixAsset(url: string): string {
  if (/^[a-z]+:/i.test(url)) return url;
  const path = url.startsWith("/") ? url : `/${url}`;
  if (typeof window === "undefined") return path;
  const prefix = previewPathPrefix(window.location.hostname, window.location.pathname);
  if (!prefix || path.startsWith(`${prefix}/`)) return path;
  return `${prefix}${path}`;
}

let workerReady: Promise<typeof import("pdfjs-dist")> | null = null;

function loadPdfjs(): Promise<typeof import("pdfjs-dist")> {
  workerReady ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = prefixAsset(worker.default);
    return pdfjs;
  })();
  return workerReady;
}

function linesFromGlyphs(glyphs: Glyph[]): PdfLine[] {
  const rows: Glyph[][] = [];
  const sorted = [...glyphs].sort((a, b) => b.y - a.y || a.x - b.x);
  for (const glyph of sorted) {
    const row = rows.find((group) => Math.abs(group[0].y - glyph.y) <= Math.max(group[0].size, glyph.size) * 0.45);
    if (row) row.push(glyph);
    else rows.push([glyph]);
  }
  const lines: PdfLine[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let segment: Glyph[] = [];
    const flush = () => {
      if (segment.length === 0) return;
      const text = segment
        .map((glyph, index) => {
          if (index === 0) return glyph.str;
          const prev = segment[index - 1];
          const gap = glyph.x - (prev.x + prev.w);
          return gap > Math.max(prev.size, glyph.size) * 0.18 ? ` ${glyph.str}` : glyph.str;
        })
        .join("");
      const key = phrase(text);
      if (shouldTranslate(key)) {
        const size = Math.max(...segment.map((glyph) => glyph.size));
        lines.push({
          x: segment[0].x,
          y: segment[0].y,
          width: Math.max(8, segment[segment.length - 1].x + segment[segment.length - 1].w - segment[0].x),
          size: size || 12,
          key,
        });
      }
      segment = [];
    };
    for (const glyph of row) {
      const prev = segment[segment.length - 1];
      if (prev) {
        const gap = glyph.x - (prev.x + prev.w);
        if (prev.eol || gap > Math.max(prev.size, glyph.size) * 1.8) flush();
      }
      segment.push(glyph);
    }
    flush();
  }
  return lines;
}

export async function extractPdf(data: Uint8Array): Promise<PdfExtract> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: data.slice(0), useSystemFonts: false });
  try {
    const doc = await task.promise;
    const pages: PdfLine[][] = [];
    let imageOnly = 0;
    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const glyphs: Glyph[] = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const transform = item.transform as number[];
        const size = Math.max(Math.hypot(transform[2] ?? 0, transform[3] ?? 0), 1);
        glyphs.push({
          x: Number(transform[4] ?? 0),
          y: Number(transform[5] ?? 0),
          w: Number(item.width ?? size),
          h: Number(item.height ?? size),
          str: item.str,
          size,
          eol: Boolean(item.hasEOL),
        });
      }
      const lines = linesFromGlyphs(glyphs);
      if (lines.length === 0) imageOnly += 1;
      pages.push(lines);
    }
    const phrases = pages.flatMap((lines) => lines.map((line) => line.key));
    return { pages, imageOnly, phrases };
  } finally {
    await task.destroy();
  }
}


export type PdfOcrResult = { pages: PdfLine[][]; processedPages: number; recognizedPages: number; unsafeLines: number };

type TesseractOcrLine = { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } };

type TesseractModule = {
  createWorker: (languages: string, oem?: number, options?: Record<string, unknown>) => Promise<{
    recognize: (image: HTMLCanvasElement, options?: Record<string, unknown>, output?: { blocks?: boolean }) => Promise<{
      data: { blocks?: Array<{ paragraphs?: Array<{ lines?: TesseractOcrLine[] }> }> | null };
    }>;
    terminate: () => Promise<void>;
  }>;
};

function ocrLanguage(source: string): string {
  const code = source.toLowerCase().split("-")[0];
  const languages: Record<string, string> = { ru: "rus", en: "eng", kk: "kaz", de: "deu", fr: "fra", es: "spa", it: "ita", pt: "por", tr: "tur", uk: "ukr", pl: "pol", zh: "chi_sim" };
  if (code === "auto") throw new Error("Для OCR сканированного PDF выберите язык оригинала вручную.");
  const language = languages[code];
  if (!language) throw new Error("OCR пока не поддерживает выбранный язык. Выберите русский, английский, казахский или другой доступный язык OCR.");
  return language;
}

function isWhitePaper(ctx: CanvasRenderingContext2D, box: { x0: number; y0: number; x1: number; y1: number }): boolean {
  // Inspect a narrow ring around the glyph box, not the glyph pixels themselves.
  const margin = 6;
  const left = Math.max(0, Math.floor(box.x0 - margin));
  const top = Math.max(0, Math.floor(box.y0 - margin));
  const right = Math.min(ctx.canvas.width, Math.ceil(box.x1 + margin));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(box.y1 + margin));
  const width = right - left;
  const height = bottom - top;
  if (width < 4 || height < 4) return false;
  const pixels = ctx.getImageData(left, top, width, height).data;
  let white = 0;
  let sampled = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 500)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const insideGlyphBox = x >= box.x0 - left && x <= box.x1 - left && y >= box.y0 - top && y <= box.y1 - top;
      if (insideGlyphBox) continue;
      const offset = (y * width + x) * 4;
      if (pixels[offset] > 245 && pixels[offset + 1] > 245 && pixels[offset + 2] > 245) white += 1;
      sampled += 1;
    }
  }
  return sampled > 0 && white / sampled >= 0.985;
}

/**
 * OCR only image-only pages. Text is accepted for PDF replacement only when
 * its rendered source region is near-white; colored/photo backgrounds remain untouched.
 * Tesseract.js and language data are loaded from jsDelivr at runtime.
 */
export async function recognizeScannedPdf(
  data: Uint8Array,
  sourceLanguage: string,
  onPageProgress: (done: number, total: number) => void = () => undefined,
  signal?: AbortSignal,
): Promise<PdfOcrResult> {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      const error = new Error("Распознавание PDF остановлено.");
      error.name = "AbortError";
      throw error;
    }
  };
  throwIfAborted();
  if (typeof document === "undefined") throw new Error("Распознавание PDF доступно в браузере.");
  const language = ocrLanguage(sourceLanguage);
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: data.slice(0), useSystemFonts: false });
  let worker: Awaited<ReturnType<TesseractModule["createWorker"]>> | null = null;
  try {
    const doc = await task.promise;
    throwIfAborted();
    const pages: PdfLine[][] = Array.from({ length: doc.numPages }, () => []);
    const existing = await Promise.all(Array.from({ length: doc.numPages }, async (_, index) => {
      const page = await doc.getPage(index + 1);
      const content = await page.getTextContent();
      return content.items.some((item) => "str" in item && item.str.trim().length > 0);
    }));
    throwIfAborted();
    const targets = existing.map((hasText, index) => hasText ? -1 : index).filter((index) => index >= 0);
    if (targets.length === 0) return { pages, processedPages: 0, recognizedPages: 0, unsafeLines: 0 };
    const tesseractUrl = "https://cdn.jsdelivr.net/npm/tesseract.js@6/+esm";
    const tesseract = await import(/* @vite-ignore */ tesseractUrl) as unknown as TesseractModule;
    worker = await tesseract.createWorker(language, 1, {
      workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@6/dist/worker.min.js",
      langPath: "https://tessdata.projectnaptha.com/4.0.0",
      corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@6",
    });
    let unsafeLines = 0;
    let recognizedPages = 0;
    for (let cursor = 0; cursor < targets.length; cursor += 1) {
      throwIfAborted();
      const pageIndex = targets[cursor];
      const page = await doc.getPage(pageIndex + 1);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Не удалось подготовить страницу PDF для OCR.");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      // Tesseract.js v6 disables structured outputs by default. Request blocks
      // explicitly and read line boxes from each block's paragraphs.
      const result = await worker.recognize(canvas, {}, { blocks: true });
      throwIfAborted();
      const recognizedLines = (result.data.blocks ?? []).flatMap((block) =>
        (block.paragraphs ?? []).flatMap((paragraph) => paragraph.lines ?? []),
      );
      const lines: PdfLine[] = [];
      for (const line of recognizedLines) {
        const key = phrase(line.text);
        if (!shouldTranslate(key)) continue;
        const safeToReplace = isWhitePaper(ctx, line.bbox);
        if (!safeToReplace) unsafeLines += 1;
        lines.push({
          x: line.bbox.x0 / 2,
          y: page.getViewport({ scale: 1 }).height - line.bbox.y1 / 2,
          width: Math.max(8, (line.bbox.x1 - line.bbox.x0) / 2),
          size: Math.max(5, (line.bbox.y1 - line.bbox.y0) / 2),
          key,
          safeToReplace,
        });
      }
      pages[pageIndex] = lines;
      if (lines.length > 0) recognizedPages += 1;
      onPageProgress(cursor + 1, targets.length);
      canvas.width = 0;
      canvas.height = 0;
    }
    return { pages, processedPages: targets.length, recognizedPages, unsafeLines };
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
}

export async function loadPdfFont(): Promise<Uint8Array> {
  const response = await fetch(prefixAsset("/fonts/NotoSans-Regular.ttf"));
  if (!response.ok) throw new Error("Не удалось загрузить шрифт для PDF.");
  return new Uint8Array(await response.arrayBuffer());
}

export async function renderPdf(
  data: Uint8Array,
  extracted: PdfExtract,
  dict: Map<string, string>,
  fontBytes: Uint8Array,
): Promise<{ bytes: Uint8Array; skipped: number }> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const src = await PDFDocument.load(data.slice(0));
  // pdf-lib requires fontkit to embed custom Unicode fonts (for Cyrillic,
  // Kazakh and other non-ASCII text). Load the pinned browser UMD build once.
  const fontkit = await loadFontkit();
  src.registerFontkit(fontkit as Parameters<typeof src.registerFontkit>[0]);
  const font = await src.embedFont(fontBytes, { subset: true });
  let skipped = 0;
  for (let index = 0; index < extracted.pages.length; index += 1) {
    const page = src.getPage(index);
    const lines = extracted.pages[index] ?? [];
    const draws: Array<{ line: PdfLine; text: string; size: number; width: number }> = [];
    for (const line of lines) {
      const translated = dict.get(line.key);
      if (!translated || line.safeToReplace === false) continue;
      let size = line.size;
      let text = translated;
      try {
        while (size > 5 && font.widthOfTextAtSize(text, size) > Math.max(line.width, size * 2)) size *= 0.9;
        const width = font.widthOfTextAtSize(text, size);
        // OCR text is only overlaid inside its detected source box. Never widen
        // a white mask into adjacent columns, captions, figures, or page content.
        if (width > line.width) {
          skipped += 1;
          continue;
        }
        draws.push({ line, text, size, width });
      } catch {
        let safe = "";
        for (const char of translated) {
          const next = safe + char;
          try {
            font.widthOfTextAtSize(next, Math.max(size, 6));
            safe = next;
          } catch {
            /* glyph is outside the PDF font */
          }
        }
        if (!safe.trim()) {
          skipped += 1;
          continue;
        }
        text = safe;
        try {
          const width = font.widthOfTextAtSize(text, size);
          if (width > line.width) {
            skipped += 1;
            continue;
          }
          draws.push({ line, text, size, width });
        } catch {
          skipped += 1;
        }
      }
    }
    for (const draw of draws) {
      page.drawRectangle({
        x: draw.line.x - 0.6,
        y: draw.line.y - draw.size * 0.28,
        width: draw.line.width + 1.2,
        height: draw.size * 1.2,
        color: rgb(1, 1, 1),
      });
    }
    for (const draw of draws) {
      try {
        page.drawText(draw.text, {
          x: draw.line.x,
          y: draw.line.y,
          size: draw.size,
          font,
          color: rgb(0.11, 0.09, 0.07),
        });
      } catch {
        skipped += 1;
      }
    }
  }
  const bytes = await src.save();
  return { bytes, skipped };
}
