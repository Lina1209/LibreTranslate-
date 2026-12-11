export type LtLanguage = {
  code: string;
  name: string;
  targets: string[];
};

export type LtSettings = {
  apiKeys: boolean;
  charLimit: number;
  keyRequired: boolean;
  suggestions: boolean;
};

export type LtProbe = {
  languages: LtLanguage[];
  settings: LtSettings;
  baseUrl: string;
};

export type HistoryItem = {
  id: string;
  source: string;
  target: string;
  q: string;
  translated: string;
  at: number;
};

export type Channel = "browser" | "relay";

const RU: Record<string, string> = {
  auto: "Определить язык",
  sq: "Албанский",
  ar: "Арабский",
  az: "Азербайджанский",
  eu: "Баскский",
  bn: "Бенгальский",
  bg: "Болгарский",
  ca: "Каталанский",
  zt: "Китайский (традиционный)",
  zh: "Китайский",
  cs: "Чешский",
  da: "Датский",
  nl: "Нидерландский",
  en: "Английский",
  eo: "Эсперанто",
  et: "Эстонский",
  fi: "Финский",
  fr: "Французский",
  gl: "Галисийский",
  ka: "Грузинский",
  de: "Немецкий",
  el: "Греческий",
  he: "Иврит",
  hi: "Хинди",
  hu: "Венгерский",
  id: "Индонезийский",
  ga: "Ирландский",
  it: "Итальянский",
  ja: "Японский",
  ko: "Корейский",
  ky: "Киргизский",
  lv: "Латышский",
  lt: "Литовский",
  ms: "Малайский",
  nb: "Норвежский",
  no: "Норвежский",
  fa: "Персидский",
  pl: "Польский",
  pt: "Португальский",
  pb: "Португальский (Бразилия)",
  "pt-br": "Португальский (Бразилия)",
  "zh-hans": "Китайский",
  "zh-hant": "Китайский (традиционный)",
  ro: "Румынский",
  ru: "Русский",
  sr: "Сербский",
  sw: "Суахили",
  sk: "Словацкий",
  sl: "Словенский",
  es: "Испанский",
  sv: "Шведский",
  tl: "Тагальский",
  th: "Тайский",
  tr: "Турецкий",
  uk: "Украинский",
  ur: "Урду",
  vi: "Вьетнамский",
};

export function languageLabel(code: string, fallbackName?: string): string {
  return RU[code] ?? RU[code.toLowerCase()] ?? fallbackName ?? code;
}

const LANGUAGE_CODE = /^[A-Za-z]{2,12}(?:-[A-Za-z0-9]{2,8})?$/;

export function isLanguageCode(code: string): boolean {
  return LANGUAGE_CODE.test(code);
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Укажите адрес сервера.");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Адрес не похож на ссылку. Нужен вид https://ваш-сервер.");
  }
  if (url.protocol !== "https:") {
    throw new Error("В поле нужен адрес с HTTPS. HTTP из браузера к переводу не подойдёт.");
  }
  if (url.username || url.password) {
    throw new Error("Не вставляйте логин и пароль в адрес. Ключ API — отдельное поле.");
  }
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal" ||
    host === "metadata.internal"
  ) {
    throw new Error("Нужен публичный HTTPS-адрес. Локальный хост отсюда недоступен.");
  }
  let path = url.pathname.replace(/\/+$/, "");
  for (const suffix of ["/translate", "/languages", "/detect", "/frontend/settings"]) {
    if (path.endsWith(suffix)) path = path.slice(0, -suffix.length);
  }
  url.pathname = path && path !== "/" ? path : "";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function endpoint(baseUrl: string, path: string): string {
  const base = normalizeBaseUrl(baseUrl);
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export function parseLanguages(payload: unknown): LtLanguage[] {
  if (!Array.isArray(payload)) {
    throw new Error("Сервер не вернул список языков. Проверьте, что это корень LibreTranslate.");
  }
  const languages: LtLanguage[] = [];
  for (const item of payload) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const code = typeof row.code === "string" ? row.code.trim() : "";
    const name = typeof row.name === "string" ? row.name.trim() : code;
    if (!isLanguageCode(code)) continue;
    const targets = Array.isArray(row.targets)
      ? row.targets.filter((t): t is string => typeof t === "string" && isLanguageCode(t.trim())).map((t) => t.trim())
      : [];
    languages.push({ code, name, targets });
  }
  if (languages.length === 0) {
    throw new Error(
      "На сервере нет языковых моделей. Запустите LibreTranslate с нужными кодами, например LT_LOAD_ONLY=en,ru,es,fr,de.",
    );
  }
  return languages.sort((a, b) => {
    const rank = (code: string) => (code === "ru" ? 0 : code === "en" ? 1 : 2);
    const d = rank(a.code) - rank(b.code);
    if (d !== 0) return d;
    return languageLabel(a.code, a.name).localeCompare(languageLabel(b.code, b.name), "ru");
  });
}

export function parseSettings(payload: unknown): LtSettings {
  const row = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const limit = typeof row.charLimit === "number" && row.charLimit > 0 ? row.charLimit : 0;
  return {
    apiKeys: Boolean(row.apiKeys),
    charLimit: limit,
    keyRequired: Boolean(row.keyRequired) || Boolean(row.apiKeys && row.requiresApiKey),
    suggestions: row.suggestions !== false,
  };
}

export function routeNote(languages: LtLanguage[], source: string, target: string): string | null {
  if (!target || source === "auto") return null;
  const from = languages.find((l) => l.code === source);
  if (!from) return null;
  if (from.targets.includes(target)) return "Прямая модель на сервере";
  return "Прямой пары нет — Argos повернёт через промежуточный язык, обычно английский";
}

export function readErrorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error: unknown }).error;
    if (typeof error === "string" && error.trim()) {
      if (/api[ -]?key|schlüssel/i.test(error)) {
        return "Сервер просит ключ API. Впишите его в поле ключа или укажите свой LibreTranslate, где ключ не нужен.";
      }
      return error.trim();
    }
  }
  if (status === 400) return "Сервер отклонил запрос. Проверьте языки и длину текста.";
  if (status === 401 || status === 403) return "Сервер просит ключ API. Впишите его в поле ключа.";
  if (status === 404) return "На этом адресе нет API LibreTranslate.";
  if (status === 429) return "Сервер ограничил частоту запросов. Подождите немного.";
  if (status === 502 || status === 503 || status === 504) return "Бесплатный сервер перевода спит или перегружен. Подождите минуту и повторите — на бесплатном тарифе первый запрос после простоя идёт долго.";
  if (status >= 500) return "Сервер перевода ответил ошибкой. Попробуйте ещё раз.";
  return `Сервер ответил кодом ${status}.`;
}

export const STORAGE_KEY = "libretranslate.desk.v1";

export const DEFAULT_SERVER_URL = "https://libretranslate-engine-lina.onrender.com";

export const SETUP_SNIPPET = `docker run -d --restart unless-stopped \\
  --name libretranslate -p 5000:5000 \\
  -e LT_UPDATE_MODELS=true \\
  -e LT_LOAD_ONLY=en,ru,es,fr,de,pt,zh,tr,ar,hi,uk,ky \\
  libretranslate/libretranslate:latest`;
