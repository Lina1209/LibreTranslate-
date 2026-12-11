export type MarkupKind = "docx" | "pptx" | "cell" | "odf";

const SPECS: Record<MarkupKind, { blocks: string[]; texts: string[] | null }> = {
  docx: { blocks: ["w:p"], texts: ["w:t"] },
  pptx: { blocks: ["a:p"], texts: ["a:t"] },
  cell: { blocks: ["si", "is"], texts: ["t"] },
  odf: { blocks: ["text:p", "text:h"], texts: null },
};

export function shouldTranslate(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) return false;
  if (!/\p{L}/u.test(trimmed)) return false;
  if (/^(https?:\/\/|mailto:)\S+$/i.test(trimmed)) return false;
  if (/^[\d\s.,:;/%+−\-–—#№]+$/u.test(trimmed)) return false;
  return true;
}

export function phrase(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const AMP = "\u0026";

export function decodeXml(value: string): string {
  return value
    .replace(new RegExp(`${AMP}#x([0-9a-fA-F]+);`, "g"), (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(new RegExp(`${AMP}#(\\d+);`, "g"), (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll(`${AMP}nbsp;`, " ")
    .replaceAll(`${AMP}lt;`, "<")
    .replaceAll(`${AMP}gt;`, ">")
    .replaceAll(`${AMP}quot;`, '"')
    .replaceAll(`${AMP}apos;`, "'")
    .replaceAll(`${AMP}amp;`, AMP);
}

export function encodeXml(value: string): string {
  return value
    .replaceAll(AMP, `${AMP}amp;`)
    .replaceAll("<", `${AMP}lt;`)
    .replaceAll(">", `${AMP}gt;`)
    .replaceAll('"', `${AMP}quot;`);
}

function escapeTag(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function blockRegex(name: string): RegExp {
  const tag = escapeTag(name);
  return new RegExp(`<${tag}(?=[\\s>])[^>]*>[\\s\\S]*?</${tag}>`, "g");
}

function textTagRegex(name: string): RegExp {
  const tag = escapeTag(name);
  return new RegExp(`(<${tag}(?=[\\s>/])[^>]*>)([\\s\\S]*?)(</${tag}>)`, "g");
}

function blockPhrase(block: string, tags: string[] | null): string {
  const parts: string[] = [];
  if (tags) {
    for (const tag of tags) {
      for (const match of block.matchAll(textTagRegex(tag))) parts.push(decodeXml(match[2] ?? ""));
    }
  } else {
    for (const match of block.matchAll(/>([^<]*)</g)) parts.push(decodeXml(match[1] ?? ""));
  }
  return phrase(parts.join(""));
}

function applyBlock(block: string, tags: string[] | null, translated: string): string {
  const matches = tags
    ? tags.flatMap((tag) => [...block.matchAll(textTagRegex(tag))].map((match) => ({
        full: match[0],
        open: match[1] ?? "",
        inner: match[2] ?? "",
        close: match[3] ?? "",
      })))
    : [...block.matchAll(/>([^<]*)</g)].map((match) => ({
        full: match[0],
        open: ">",
        inner: match[1] ?? "",
        close: "<",
      }));
  const textual = matches.map((match) => ({ ...match, decoded: decodeXml(match.inner) }))
    .filter((node) => node.decoded.trim());
  if (!textual.length) return block;

  const weights = textual.map((node) => (node.decoded.trim().match(/\S+/gu) ?? []).length);
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  const translatedWords = translated.trim().match(/\S+/gu) ?? [];
  if (!translatedWords.length || !totalWeight) return block;

  let consumedWeight = 0;
  let consumedWords = 0;
  const replacements = textual.map((node, index) => {
    consumedWeight += weights[index] ?? 0;
    const end = index === textual.length - 1
      ? translatedWords.length
      : Math.round((consumedWeight / totalWeight) * translatedWords.length);
    const assigned = translatedWords.slice(consumedWords, Math.max(consumedWords, end));
    consumedWords = Math.max(consumedWords, end);
    const lead = /^\s*/.exec(node.decoded)?.[0] ?? "";
    const trail = /\s*$/.exec(node.decoded)?.[0] ?? "";
    const next = `${lead}${assigned.join(" ")}${trail}`;
    const open = tags && !node.open.includes("xml:space")
      ? node.open.replace(/>$/, ' xml:space="preserve">')
      : node.open;
    return `${open}${encodeXml(next)}${node.close}`;
  });

  let textIndex = 0;
  let result = block;
  const patterns = tags ?? [null];
  for (const tag of patterns) {
    const expression = tag ? textTagRegex(tag) : />([^<]*)</g;
    result = result.replace(expression, (full, first: string, second: string) => {
      const inner = tag ? second : first;
      if (!decodeXml(inner ?? "").trim()) return full;
      const replacement = replacements[textIndex];
      textIndex += 1;
      return replacement ?? full;
    });
  }
  return result;
}
export function harvestMarkup(xml: string, kind: MarkupKind): string[] {
  const spec = SPECS[kind];
  const found: string[] = [];
  for (const blockName of spec.blocks) {
    for (const match of xml.matchAll(blockRegex(blockName))) {
      const key = blockPhrase(match[0], spec.texts);
      if (shouldTranslate(key)) found.push(key);
    }
  }
  return found;
}

export function applyMarkup(xml: string, kind: MarkupKind, dict: Map<string, string>): string {
  const spec = SPECS[kind];
  let out = xml;
  for (const blockName of spec.blocks) {
    out = out.replace(blockRegex(blockName), (block) => {
      const key = blockPhrase(block, spec.texts);
      const translated = dict.get(key);
      if (!translated || translated === key) return block;
      return applyBlock(block, spec.texts, translated);
    });
  }
  return out;
}

function maskSkipped(html: string): { masked: string; skips: string[] } {
  const skips: string[] = [];
  const masked = html.replace(
    /<!--[\s\S]*?-->|<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (block) => {
      const token = `\u0000SKIP${skips.length}\u0000`;
      skips.push(block);
      return token;
    },
  );
  return { masked, skips };
}

function unmask(masked: string, skips: string[]): string {
  return masked.replace(/\u0000SKIP(\d+)\u0000/g, (_, index: string) => skips[Number(index)] ?? "");
}

export function harvestHtml(html: string): string[] {
  const { masked } = maskSkipped(html);
  const found: string[] = [];
  for (const match of masked.matchAll(/>([^<]+)</g)) {
    const key = phrase(decodeXml(match[1] ?? ""));
    if (shouldTranslate(key)) found.push(key);
  }
  return found;
}

export function applyHtml(html: string, dict: Map<string, string>): string {
  const { masked, skips } = maskSkipped(html);
  const next = masked.replace(/>([^<]+)</g, (full, inner: string) => {
    const decoded = decodeXml(inner);
    const key = phrase(decoded);
    const translated = dict.get(key);
    if (!translated || translated === key) return full;
    const lead = /^\s*/.exec(decoded)?.[0] ?? "";
    const trail = /\s*$/.exec(decoded)?.[0] ?? "";
    return `>${encodeXml(`${lead}${translated}${trail}`)}<`;
  });
  return unmask(next, skips);
}

function newlineStyle(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

export function harvestProse(text: string): string[] {
  const norm = text.replace(/\r\n/g, "\n");
  const found: string[] = [];
  for (const part of norm.split(/\n[ \t]*\n/)) {
    const key = phrase(part);
    if (shouldTranslate(key)) found.push(key);
  }
  return found;
}

export function applyProse(text: string, dict: Map<string, string>): string {
  const nl = newlineStyle(text);
  const norm = text.replace(/\r\n/g, "\n");
  const out = norm.replace(/(^|\n[ \t]*\n)([\s\S]*?)(?=\n[ \t]*\n|$)/g, (full, lead: string, body: string) => {
    const key = phrase(body);
    const translated = dict.get(key);
    if (!translated || translated === key) return full;
    const edgeLead = /^\s*/.exec(body)?.[0] ?? "";
    const edgeTrail = /\s*$/.exec(body)?.[0] ?? "";
    return `${lead}${edgeLead}${translated}${edgeTrail}`;
  });
  return nl === "\r\n" ? out.replace(/\n/g, "\r\n") : out;
}

function cueBody(block: string): { head: string; body: string } | null {
  const lines = block.split("\n");
  const timeIndex = lines.findIndex((line) => line.includes("-->"));
  if (timeIndex < 0) return null;
  return {
    head: lines.slice(0, timeIndex + 1).join("\n"),
    body: lines.slice(timeIndex + 1).join("\n"),
  };
}

function keepCue(block: string): boolean {
  return /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(block);
}

export function harvestCues(text: string): string[] {
  const norm = text.replace(/\r\n/g, "\n");
  const found: string[] = [];
  for (const block of norm.split(/\n{2,}/)) {
    if (keepCue(block)) continue;
    const cue = cueBody(block);
    if (!cue) continue;
    const key = phrase(cue.body);
    if (shouldTranslate(key)) found.push(key);
  }
  return found;
}

export function applyCues(text: string, dict: Map<string, string>): string {
  const nl = newlineStyle(text);
  const norm = text.replace(/\r\n/g, "\n");
  const pieces = norm.split(/(\n{2,})/);
  const out = pieces
    .map((part) => {
      if (/^\n{2,}$/.test(part) || keepCue(part)) return part;
      const cue = cueBody(part);
      if (!cue) return part;
      const key = phrase(cue.body);
      const translated = dict.get(key);
      if (!translated || translated === key) return part;
      return `${cue.head}\n${translated}`;
    })
    .join("");
  return nl === "\r\n" ? out.replace(/\n/g, "\r\n") : out;
}

export function detectSeparator(text: string, force?: string): string {
  if (force) return force;
  const line = text.split(/\r?\n/, 1)[0] ?? "";
  let best = ",";
  let score = 0;
  for (const sep of [";", "\t", ","]) {
    const count = line.split(sep).length - 1;
    if (count > score) {
      score = count;
      best = sep;
    }
  }
  return best;
}

export function parseTable(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function escapeCell(cell: string, sep: string): string {
  if (cell.includes('"') || cell.includes("\n") || cell.includes("\r") || cell.includes(sep)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

export function harvestTable(text: string, sep: string): string[] {
  const found: string[] = [];
  for (const row of parseTable(text, sep)) {
    for (const cell of row) {
      const key = phrase(cell);
      if (shouldTranslate(key)) found.push(key);
    }
  }
  return found;
}

export function applyTable(text: string, sep: string, dict: Map<string, string>): string {
  const nl = newlineStyle(text);
  const trailing = /\r?\n$/.test(text);
  const rows = parseTable(text, sep).map((row) =>
    row
      .map((cell) => {
        const key = phrase(cell);
        const translated = dict.get(key);
        return escapeCell(translated && translated !== key ? translated : cell, sep);
      })
      .join(sep),
  );
  let out = rows.join(nl);
  if (trailing) out += nl;
  return out;
}

function walkJson(value: unknown, visit: (value: string) => string): unknown {
  if (typeof value === "string") return visit(value);
  if (Array.isArray(value)) return value.map((item) => walkJson(item, visit));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = walkJson(item, visit);
    return out;
  }
  return value;
}

export function harvestJson(text: string): string[] {
  const parsed = JSON.parse(text) as unknown;
  const found: string[] = [];
  walkJson(parsed, (value) => {
    const key = phrase(value);
    if (shouldTranslate(key)) found.push(key);
    return value;
  });
  return found;
}

export function applyJson(text: string, dict: Map<string, string>): string {
  const parsed = JSON.parse(text) as unknown;
  const next = walkJson(parsed, (value) => {
    const key = phrase(value);
    return dict.get(key) ?? value;
  });
  const indent = text.includes("\n\t") ? "\t" : text.includes("\n") ? 2 : undefined;
  const trailing = /\r?\n$/.test(text);
  const nl = newlineStyle(text);
  let out = JSON.stringify(next, null, indent);
  if (trailing) out += "\n";
  return nl === "\r\n" ? out.replace(/\n/g, "\r\n") : out;
}
