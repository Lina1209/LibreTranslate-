import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { readDetection, readTranslation, readTranslationList } from "@/lib/lt-browser";
import {
  endpoint,
  isLanguageCode,
  normalizeBaseUrl,
  parseLanguages,
  parseSettings,
  readErrorMessage,
  type LtProbe,
  DEFAULT_SERVER_URL,
} from "@/lib/lt-shared";

export type RelayRequest = {
  baseUrl: string;
  apiKey: string;
  op: "probe" | "translate" | "detect";
  q?: string;
  pieces?: string[];
  source?: string;
  target?: string;
  format?: "text" | "html";
  alternatives?: number;
};

export type RelayResult =
  | { ok: true; probe: LtProbe }
  | { ok: true; translation: ReturnType<typeof readTranslation> }
  | { ok: true; pieces: string[] }
  | { ok: true; detected: string | null }
  | { ok: false; error: string };

async function readLimited(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const limit = 1_000_000;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("Ответ сервера слишком большой.");
    }
    chunks.push(value);
  }
  const text = new TextDecoder().decode(concat(chunks, total));
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (text.trimStart().startsWith("<")) {
      throw new Error("Сервер вернул страницу, а не API. Укажите корень LibreTranslate.");
    }
    throw new Error("Сервер ответил не в формате JSON.");
  }
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function callServer(
  baseUrl: string,
  path: "/languages" | "/translate" | "/detect" | "/frontend/settings",
  apiKey: string,
  body?: Record<string, unknown>,
): Promise<unknown> {
  const normalized = normalizeBaseUrl(baseUrl);
  const url = new URL(endpoint(normalized, path));
  if (apiKey && !body) url.searchParams.set("api_key", apiKey);
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(path === "/languages" ? 300_000 : path === "/translate" ? 120_000 : 45_000),
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify({ ...body, ...(apiKey ? { api_key: apiKey } : {}) }) : undefined,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/redirect/i.test(message)) {
      throw new Error("Сервер перенаправляет запрос. Укажите конечный адрес с HTTPS.");
    }
    throw new Error("Не удалось соединиться с сервером. Проверьте адрес и что он открыт по HTTPS.");
  }
  if (new URL(response.url).origin !== url.origin) {
    throw new Error("Сервер перенаправил запрос на другой домен. Проверьте адрес движка.");
  }
  const payload = await readLimited(response);
  if (!response.ok) throw new Error(readErrorMessage(payload, response.status));
  return payload;
}

function clean(input: RelayRequest, trustedBaseUrl: string): RelayRequest {
  // Never accept an upstream URL from the browser: this prevents SSRF and keeps
  // every relay request pinned to the owner-configured LibreTranslate engine.
  const baseUrl = normalizeBaseUrl(trustedBaseUrl);
  const apiKey = String(input.apiKey ?? "").trim().slice(0, 200);
  const op = input.op;
  if (op !== "probe" && op !== "translate" && op !== "detect") {
    throw new Error("Неизвестная операция.");
  }
  const q = typeof input.q === "string" ? input.q.slice(0, 20_000) : "";
  const pieces = Array.isArray(input.pieces)
    ? input.pieces.filter((item): item is string => typeof item === "string").slice(0, 12).map((item) => item.slice(0, 4000))
    : [];
  const source = typeof input.source === "string" ? input.source : "auto";
  const target = typeof input.target === "string" ? input.target : "";
  const format = input.format === "html" ? "html" : "text";
  const alternatives = Math.max(0, Math.min(3, Number(input.alternatives) || 0));
  if (op !== "probe") {
    const batch = pieces.length > 0;
    if (!batch && !q.trim()) throw new Error("Введите текст.");
    if (batch && pieces.some((item) => !item.trim())) throw new Error("Пустой фрагмент файла.");
    if (batch && pieces.reduce((sum, item) => sum + item.length, 0) > 20_000) {
      throw new Error("Слишком большой фрагмент файла.");
    }
    if (source !== "auto" && !isLanguageCode(source)) throw new Error("Неизвестный язык оригинала.");
    if (op === "translate" && !isLanguageCode(target)) throw new Error("Неизвестный язык перевода.");
    if (op === "translate" && source === target) throw new Error("Языки оригинала и перевода совпадают.");
  }
  return { baseUrl, apiKey, op, q, pieces, source, target, format, alternatives };
}

export const relayLibre = createServerFn({ method: "POST" })
  .validator((data: RelayRequest) => data)
  .handler(async ({ data }): Promise<RelayResult> => {
    try {
      const runtimeEnv = env as unknown as { LIBRETRANSLATE_URL?: string };
      const trustedBaseUrl = normalizeBaseUrl(runtimeEnv.LIBRETRANSLATE_URL || DEFAULT_SERVER_URL);
      const input = clean(data, trustedBaseUrl);
      if (input.op === "probe") {
        const languages = parseLanguages(await callServer(input.baseUrl, "/languages", input.apiKey));
        let settings = parseSettings(null);
        try {
          settings = parseSettings(
            await callServer(input.baseUrl, "/frontend/settings", input.apiKey),
          );
        } catch {
          settings = parseSettings(null);
        }
        const probe: LtProbe = {
          languages,
          settings,
          baseUrl: endpoint(input.baseUrl, "/").replace(/\/$/, ""),
        };
        return { ok: true, probe };
      }
      if (input.op === "detect") {
        const payload = await callServer(input.baseUrl, "/detect", input.apiKey, { q: input.q });
        return { ok: true, detected: readDetection(payload) };
      }
      if (input.pieces && input.pieces.length > 0) {
        const payload = await callServer(input.baseUrl, "/translate", input.apiKey, {
          q: input.pieces,
          source: input.source,
          target: input.target,
          format: "text",
          alternatives: 0,
        });
        const pieces = readTranslationList(payload);
        if (pieces.length !== input.pieces.length) {
          return { ok: false, error: "Сервер не принял пачку фрагментов." };
        }
        return { ok: true, pieces };
      }
      const payload = await callServer(input.baseUrl, "/translate", input.apiKey, {
        q: input.q,
        source: input.source,
        target: input.target,
        format: input.format,
        alternatives: input.alternatives,
      });
      return { ok: true, translation: readTranslation(payload) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Не удалось выполнить запрос." };
    }
  });
