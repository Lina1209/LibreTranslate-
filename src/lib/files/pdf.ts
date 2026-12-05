import { phrase, shouldTranslate } from "@/lib/files/markup";
import { previewPathPrefix } from "@/lib/preview-path-prefix";

export type PdfLine = {
  x: number;
  y: number;
  width: number;
  size: number;
  key: string;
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
  const font = await src.embedFont(fontBytes, { subset: true });
  let skipped = 0;
  for (let index = 0; index < extracted.pages.length; index += 1) {
    const page = src.getPage(index);
    const lines = extracted.pages[index] ?? [];
    const draws: Array<{ line: PdfLine; text: string; size: number; width: number }> = [];
    for (const line of lines) {
      const translated = dict.get(line.key);
      if (!translated) continue;
      let size = line.size;
      let text = translated;
      try {
        while (size > 5 && font.widthOfTextAtSize(text, size) > Math.max(line.width, size * 2)) size *= 0.9;
        const width = font.widthOfTextAtSize(text, size);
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
        width: Math.max(draw.line.width, draw.width) + 1.2,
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
