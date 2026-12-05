import {
  endpoint,
  parseLanguages,
  parseSettings,
  readErrorMessage,
  type LtProbe,
} from "@/lib/lt-shared";

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (text.trimStart().startsWith("<")) {
      throw new Error("Сервер вернул страницу, а не API. Укажите корень LibreTranslate по HTTPS.");
    }
    throw new Error("Сервер ответил не в формате JSON.");
  }
}

async function call(
  baseUrl: string,
  path: string,
  apiKey: string,
  init?: { method: "POST"; body: Record<string, unknown> },
): Promise<unknown> {
  const url = new URL(endpoint(baseUrl, path));
  if (apiKey && !init) url.searchParams.set("api_key", apiKey);
  let response: Response;
  try {
    response = await fetch(url, {
      method: init?.method ?? "GET",
      mode: "cors",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init ? { "content-type": "application/json" } : {}),
      },
      body: init
        ? JSON.stringify({ ...init.body, ...(apiKey ? { api_key: apiKey } : {}) })
        : undefined,
    });
  } catch {
    const origin = typeof window !== "undefined" ? window.location.origin : "домен приложения";
    throw new Error(
      `Браузер не достучался до сервера. Чаще всего это CORS: LibreTranslate должен разрешать запросы с ${origin}. Либо переключите канал на «Через приложение».`,
    );
  }
  const payload = await readBody(response);
  if (!response.ok) throw new Error(readErrorMessage(payload, response.status));
  return payload;
}

export async function probeBrowser(baseUrl: string, apiKey: string): Promise<LtProbe> {
  const languages = parseLanguages(await call(baseUrl, "/languages", apiKey));
  let settings = parseSettings(null);
  try {
    settings = parseSettings(await call(baseUrl, "/frontend/settings", apiKey));
  } catch {
    settings = parseSettings(null);
  }
  return { languages, settings, baseUrl: endpoint(baseUrl, "/") };
}

export async function translateBrowser(input: {
  baseUrl: string;
  apiKey: string;
  q: string;
  source: string;
  target: string;
  format: "text" | "html";
  alternatives: number;
}): Promise<{ translatedText: string; alternatives: string[]; detected?: string }> {
  const payload = await call(input.baseUrl, "/translate", input.apiKey, {
    method: "POST",
    body: {
      q: input.q,
      source: input.source,
      target: input.target,
      format: input.format,
      alternatives: input.alternatives,
    },
  });
  return readTranslation(payload);
}

export async function detectBrowser(
  baseUrl: string,
  apiKey: string,
  q: string,
): Promise<string | null> {
  const payload = await call(baseUrl, "/detect", apiKey, { method: "POST", body: { q } });
  return readDetection(payload);
}

export function readTranslation(payload: unknown): {
  translatedText: string;
  alternatives: string[];
  detected?: string;
} {
  if (!payload || typeof payload !== "object") {
    throw new Error("Пустой ответ перевода.");
  }
  const row = payload as Record<string, unknown>;
  const translatedText = typeof row.translatedText === "string" ? row.translatedText : "";
  if (!translatedText && typeof row.error === "string") throw new Error(row.error);
  const alternatives = Array.isArray(row.alternatives)
    ? row.alternatives.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  let detected: string | undefined;
  const detectedLanguage = row.detectedLanguage;
  if (detectedLanguage && typeof detectedLanguage === "object") {
    const code = (detectedLanguage as { language?: unknown }).language;
    if (typeof code === "string") detected = code;
  }
  return { translatedText, alternatives, detected };
}

export function readTranslationList(payload: unknown): string[] {
  const row = readTranslation(payload);
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  if (Array.isArray(record.translatedText)) {
    return record.translatedText.map((item) => (typeof item === "string" ? item : ""));
  }
  return row.translatedText ? [row.translatedText] : [];
}

export async function translatePiecesBrowser(input: {
  baseUrl: string;
  apiKey: string;
  pieces: string[];
  source: string;
  target: string;
}): Promise<string[]> {
  const payload = await call(input.baseUrl, "/translate", input.apiKey, {
    method: "POST",
    body: {
      q: input.pieces,
      source: input.source,
      target: input.target,
      format: "text",
      alternatives: 0,
    },
  });
  const pieces = readTranslationList(payload);
  if (pieces.length !== input.pieces.length) {
    throw new Error("Сервер не принял пачку фрагментов.");
  }
  return pieces;
}

export function readDetection(payload: unknown): string | null {
  const list = Array.isArray(payload) ? payload : [];
  let best: { code: string; confidence: number } | null = null;
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as { language?: unknown; confidence?: unknown };
    if (typeof row.language !== "string") continue;
    const confidence = typeof row.confidence === "number" ? row.confidence : 0;
    if (!best || confidence > best.confidence) best = { code: row.language, confidence };
  }
  return best?.code ?? null;
}
