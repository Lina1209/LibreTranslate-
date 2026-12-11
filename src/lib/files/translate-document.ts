import { translatePhrases } from "@/lib/files/engine";
import {
  applyCues,
  applyHtml,
  applyJson,
  applyMarkup,
  applyProse,
  applyTable,
  detectSeparator,
  harvestCues,
  harvestHtml,
  harvestJson,
  harvestMarkup,
  harvestProse,
  harvestTable,
  type MarkupKind,
} from "@/lib/files/markup";

const SUPPORTED = new Set([
  "docx",
  "docm",
  "pptx",
  "pptm",
  "xlsx",
  "xlsm",
  "odt",
  "ods",
  "odp",
  "pdf",
  "epub",
  "fb2",
  "html",
  "htm",
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "srt",
  "vtt",
]);

const MIME: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  docm: "application/vnd.ms-word.document.macroEnabled.12",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pptm: "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  pdf: "application/pdf",
  epub: "application/epub+zip",
  fb2: "application/x-fictionbook+xml;charset=utf-8",
  html: "text/html;charset=utf-8",
  htm: "text/html;charset=utf-8",
  txt: "text/plain;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  markdown: "text/markdown;charset=utf-8",
  csv: "text/csv;charset=utf-8",
  tsv: "text/tab-separated-values;charset=utf-8",
  json: "application/json;charset=utf-8",
  srt: "application/x-subrip;charset=utf-8",
  vtt: "text/vtt;charset=utf-8",
};

export type TranslatedDocument = {
  blob: Blob;
  filename: string;
  fragments: number;
  note: string;
};

export function fileExtension(name: string): string | null {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  if (!match) return null;
  const ext = match[1].toLowerCase();
  return SUPPORTED.has(ext) ? ext : null;
}

export function unsupportedReason(name: string): string | null {
  if (fileExtension(name)) return null;
  if (/\.(doc|xls|ppt)$/i.test(name)) {
    return "Старый формат Office не разбирается. Сохраните файл как DOCX, XLSX или PPTX.";
  }
  if (/\.rtf$/i.test(name)) return "RTF пока не поддерживается. Сохраните документ как DOCX.";
  return "Этот формат не разбирается. Подходят PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, FB2, HTML, TXT, MD, CSV, JSON, SRT и VTT.";
}

export function translatedName(name: string, lang: string): string {
  const clean = lang.replace(/[^\w.-]+/g, "") || "translated";
  const safe = name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "document";
  const dot = safe.lastIndexOf(".");
  if (dot <= 0) return `${safe}.${clean}`;
  return `${safe.slice(0, dot)}.${clean}${safe.slice(dot)}`;
}

function toBlob(data: Uint8Array | string, type: string): Blob {
  if (typeof data === "string") return new Blob([data], { type });
  const copy = new ArrayBuffer(data.byteLength);
  new Uint8Array(copy).set(data);
  return new Blob([copy], { type });
}

function zipPaths(ext: string, path: string): MarkupKind | "html" | "opf" | "ncx" | null {
  const name = path.replaceAll("\\", "/").toLowerCase();
  if (ext === "docx" || ext === "docm") {
    return /^word\/(document|footnotes|endnotes|comments|header\d*|footer\d*)\.xml$/.test(name) ? "docx" : null;
  }
  if (ext === "pptx" || ext === "pptm") {
    return /^ppt\/(slides\/slide\d+|notesslides\/notesslide\d+|charts\/chart\d+)\.xml$/.test(name) ? "pptx" : null;
  }
  if (ext === "xlsx" || ext === "xlsm") {
    if (name === "xl/sharedstrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(name)) return "cell";
    return null;
  }
  if (ext === "odt" || ext === "ods" || ext === "odp") {
    return name === "content.xml" || name === "styles.xml" || name === "meta.xml" ? "odf" : null;
  }
  if (ext === "epub") {
    if (name.endsWith(".opf")) return "opf";
    if (name.endsWith(".ncx")) return "ncx";
    if (/\.(xhtml|html|htm)$/.test(name)) return "html";
  }
  return null;
}

async function translateZip(
  ext: string,
  bytes: Uint8Array,
  dictFor: (phrases: string[]) => Promise<Map<string, string>>,
): Promise<{ data: Uint8Array; fragments: number; note: string }> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes);
  const files: Array<{ path: string; kind: NonNullable<ReturnType<typeof zipPaths>>; xml: string }> = [];
  const phrases: string[] = [];
  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    if (!entry || entry.dir) continue;
    const kind = zipPaths(ext, path);
    if (!kind) continue;
    const xml = await entry.async("string");
    files.push({ path, kind, xml });
    phrases.push(...harvestByKind(kind, xml));
  }
  if (phrases.length === 0) throw new Error("В файле нет текста для перевода.");
  const dict = await dictFor(phrases);
  for (const file of files) zip.file(file.path, applyByKind(file.kind, file.xml, dict));
  const data = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return { data, fragments: new Set(phrases).size, note: "" };
}

function harvestByKind(kind: NonNullable<ReturnType<typeof zipPaths>>, xml: string): string[] {
  if (kind === "html") return harvestHtml(xml);
  if (kind === "opf") return harvestTags(xml, ["dc:title", "dc:description", "dc:subject"]);
  if (kind === "ncx") return harvestTags(xml, ["text"]);
  return harvestMarkup(xml, kind);
}

function applyByKind(kind: NonNullable<ReturnType<typeof zipPaths>>, xml: string, dict: Map<string, string>): string {
  if (kind === "html") return applyHtml(xml, dict);
  if (kind === "opf") return applyTags(xml, ["dc:title", "dc:description", "dc:subject"], dict);
  if (kind === "ncx") return applyTags(xml, ["text"], dict);
  return applyMarkup(xml, kind, dict);
}

function harvestTags(xml: string, tags: string[]): string[] {
  const found: string[] = [];
  for (const tag of tags) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`<${escaped}(?=[\\s>])[^>]*>[\\s\\S]*?</${escaped}>`, "g");
    for (const match of xml.matchAll(re)) found.push(...harvestHtml(`<p>${match[0].replace(/^<[^>]+>|<\/[^>]+>$/g, "")}</p>`));
  }
  return found;
}

function applyTags(xml: string, tags: string[], dict: Map<string, string>): string {
  let out = xml;
  for (const tag of tags) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(<${escaped}(?=[\\s>])[^>]*>)([\\s\\S]*?)(</${escaped}>)`, "g");
    out = out.replace(re, (full, open: string, inner: string, close: string) => {
      const wrapped = `<p>${inner}</p>`;
      const next = applyHtml(wrapped, dict);
      const body = next.replace(/^<p>|<\/p>$/g, "");
      return body === inner ? full : `${open}${body}${close}`;
    });
  }
  return out;
}

function translatePlain(
  ext: string,
  text: string,
  dict: Map<string, string>,
): string {
  if (ext === "fb2") return applyMarkup(text, "fb2", dict);
  if (ext === "srt" || ext === "vtt") return applyCues(text, dict);
  if (ext === "csv" || ext === "tsv") return applyTable(text, detectSeparator(text, ext === "tsv" ? "\t" : undefined), dict);
  if (ext === "json") return applyJson(text, dict);
  if (ext === "html" || ext === "htm") return applyHtml(text, dict);
  return applyProse(text, dict);
}

function harvestPlainFile(ext: string, text: string): string[] {
  if (ext === "fb2") return harvestMarkup(text, "fb2");
  if (ext === "srt" || ext === "vtt") return harvestCues(text);
  if (ext === "csv" || ext === "tsv") return harvestTable(text, detectSeparator(text, ext === "tsv" ? "\t" : undefined));
  if (ext === "json") return harvestJson(text);
  if (ext === "html" || ext === "htm") return harvestHtml(text);
  return harvestProse(text);
}

export async function translateDocument(
  file: File,
  source: string,
  target: string,
  charLimit: number,
  translatePieces: (pieces: string[]) => Promise<string[]>,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
  onStage: (stage: "ocr" | "translate") => void = () => undefined,
): Promise<TranslatedDocument> {
  const ext = fileExtension(file.name);
  if (!ext) throw new Error(unsupportedReason(file.name) ?? "Формат не поддерживается.");
  if (source === target) throw new Error("Языки оригинала и перевода совпадают.");
  const filename = translatedName(file.name, target);
  const type = MIME[ext] ?? "application/octet-stream";
  const dictFor = (phrases: string[]) => translatePhrases(phrases, charLimit, translatePieces, onProgress, signal);

  if (ext === "pdf") {
    const pdf = await import("@/lib/files/pdf");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let extracted;
    try {
      extracted = await pdf.extractPdf(bytes);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/password/i.test(message)) throw new Error("PDF закрыт паролем.");
      throw new Error("Не удалось прочитать PDF. Нужен файл с текстовым слоем, не скан.");
    }
    let ocrProcessedPages = 0;
    let ocrRecognizedPages = 0;
    let ocrUnsafeLines = 0;
    if (extracted.imageOnly > 0) {
      try {
        onStage("ocr");
        const ocr = await pdf.recognizeScannedPdf(bytes, source, onProgress, signal);
        ocrProcessedPages = ocr.processedPages;
        ocrRecognizedPages = ocr.recognizedPages;
        ocrUnsafeLines = ocr.unsafeLines;
        extracted.pages = extracted.pages.map((lines, index) => lines.length > 0 ? lines : (ocr.pages[index] ?? []));
        extracted.phrases = extracted.pages.flatMap((lines) => lines.map((line) => line.key));
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        throw new Error(message || "Не удалось распознать сканированные страницы PDF. Проверьте подключение к интернету и язык оригинала.");
      }
    }
    if (extracted.phrases.length === 0) {
      throw new Error("В PDF не удалось извлечь текст. Проверьте качество скана и выбранный язык оригинала.");
    }
    onStage("translate");
    const dict = await dictFor(extracted.phrases);
    const font = await pdf.loadPdfFont();
    const rendered = await pdf.renderPdf(bytes, extracted, dict, font);
    const notes = ["Создан отдельный PDF. Страницы и изображения исходника сохранены; заменён только текст, который удалось безопасно распознать и разместить. Строки, которые не поместились, не распознаны или находятся на неоднородном фоне, остаются без изменений."];
    if (ocrProcessedPages > 0) {
      notes.push(`OCR обработал сканированные страницы: ${ocrProcessedPages}; текст найден на ${ocrRecognizedPages}.`);
    }
    if (ocrProcessedPages > ocrRecognizedPages) {
      notes.push(`${ocrProcessedPages - ocrRecognizedPages} страниц обработаны, но текст не распознан; они оставлены без изменений.`);
    }
    if (ocrUnsafeLines > 0) {
      notes.push(`${ocrUnsafeLines} строк на цветном или неоднородном фоне оставлены без замены, чтобы не повредить оригинальный фон.`);
    }
    if (rendered.skipped > 0) notes.push("Часть строк пропущена: перевод не поместился в исходную область или шрифт не поддерживает символы.");
    return {
      blob: toBlob(rendered.bytes, type),
      filename,
      fragments: new Set(extracted.phrases).size,
      note: notes.join(" "),
    };
  }

  if (["docx", "docm", "pptx", "pptm", "xlsx", "xlsm", "odt", "ods", "odp", "epub"].includes(ext)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const zip = await translateZip(ext, bytes, dictFor);
    return {
      blob: toBlob(zip.data, type),
      filename,
      fragments: zip.fragments,
      note: "Новый файл того же формата. Оформление абзацев, слайдов и ячеек сохранено; на сервере приложения файл не хранится.",
    };
  }

  const text = await file.text();
  let phrases: string[];
  try {
    phrases = harvestPlainFile(ext, text);
  } catch {
    throw new Error(ext === "json" ? "JSON не разбирается." : "Не удалось прочитать файл.");
  }
  if (phrases.length === 0) throw new Error("В файле нет текста для перевода.");
  const dict = await dictFor(phrases);
  let translated: string;
  try {
    translated = translatePlain(ext, text, dict);
  } catch {
    throw new Error(ext === "json" ? "JSON не разбирается." : "Не удалось собрать перевод.");
  }
  return {
    blob: toBlob(translated, type),
    filename,
    fragments: new Set(phrases).size,
    note: "Скачивается новый файл. Исходный остаётся у вас, здесь он держится только до следующего.",
  };
}
