import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeftRight,
  Check,
  Copy,
  FileText,
  KeyRound,
  Languages,
  LoaderCircle,
  Server,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FileDesk } from "@/components/file-desk";
import { detectBrowser, probeBrowser, translateBrowser, translatePiecesBrowser } from "@/lib/lt-browser";
import { relayLibre, type RelayResult } from "@/lib/lt.functions";
import {
  DEFAULT_SERVER_URL,
  languageLabel,
  routeNote,
  SETUP_SNIPPET,
  STORAGE_KEY,
  type Channel,
  type HistoryItem,
  type LtProbe,
} from "@/lib/lt-shared";

type Busy = "probe" | "translate" | "detect" | null;

type Persisted = {
  baseUrl: string;
  apiKey: string;
  channel: Channel;
  mode: "text" | "file";
  source: string;
  target: string;
  draft: string;
  translated: string;
  history: HistoryItem[];
};

const fieldClass =
  "h-12 w-full min-w-0 rounded-control border border-line bg-sheet px-3 text-base text-ink shadow-card placeholder:text-muted/70";

function unwrap(result: RelayResult, kind: "probe" | "translation" | "detected") {
  if (!result.ok) throw new Error(result.error);
  if (kind === "probe" && "probe" in result) return result.probe;
  if (kind === "translation" && "translation" in result) return result.translation;
  if (kind === "detected" && "detected" in result) return result.detected;
  throw new Error("Пустой ответ сервера.");
}

export function Desk() {
  const relay = useServerFn(relayLibre);
  const [baseUrl, setBaseUrl] = useState(DEFAULT_SERVER_URL);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [channel, setChannel] = useState<Channel>("relay");
  const [mode, setMode] = useState<"text" | "file">("file");
  const [incoming, setIncoming] = useState<File | null>(null);
  const [probe, setProbe] = useState<LtProbe | null>(null);
  const [source, setSource] = useState("auto");
  const [target, setTarget] = useState("ru");
  const [draft, setDraft] = useState("");
  const [translated, setTranslated] = useState("");
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [detected, setDetected] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState<"out" | "setup" | "origin" | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Persisted>;
        if (typeof saved.baseUrl === "string" && saved.baseUrl.trim()) setBaseUrl(saved.baseUrl);
        if (typeof saved.apiKey === "string") setApiKey(saved.apiKey);
        if (saved.channel === "browser" || saved.channel === "relay") setChannel(saved.channel);
        if (saved.mode === "text" || saved.mode === "file") setMode(saved.mode);
        if (typeof saved.source === "string") setSource(saved.source);
        if (typeof saved.target === "string") setTarget(saved.target);
        if (typeof saved.draft === "string") setDraft(saved.draft);
        if (typeof saved.translated === "string") setTranslated(saved.translated);
        if (Array.isArray(saved.history)) setHistory(saved.history.slice(0, 12));
      }
    } catch {
      /* ignore broken local storage */
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const payload: Persisted = {
      baseUrl,
      apiKey,
      channel,
      mode,
      source,
      target,
      draft,
      translated,
      history,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }, [ready, baseUrl, apiKey, channel, mode, source, target, draft, translated, history]);

  const booted = useRef(false);
  useEffect(() => {
    if (!ready || booted.current) return;
    booted.current = true;
    if (baseUrl.trim()) void connect();
    // Restore once, after the saved address is in state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (mode !== "text") return;
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void runTranslate();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, probe, draft, source, target, channel, baseUrl, apiKey, busy]);

  const limit = probe?.settings.charLimit ?? 0;
  const overLimit = limit > 0 && draft.length > limit;
  const note = useMemo(
    () => (probe ? routeNote(probe.languages, source, target) : null),
    [probe, source, target],
  );
  const directions = probe?.languages.reduce((sum, language) => sum + language.targets.length, 0) ?? 0;

  async function copy(text: string, which: "out" | "setup" | "origin") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      window.setTimeout(() => setCopied((current) => (current === which ? null : current)), 1600);
    } catch {
      setError("Не удалось скопировать. Выделите текст вручную.");
    }
  }

  async function connect(event?: FormEvent) {
    event?.preventDefault();
    setError("");
    setNotice("");
    setBusy("probe");
    try {
      const next =
        channel === "browser"
          ? await probeBrowser(baseUrl, apiKey.trim())
          : (unwrap(
              await relay({ data: { baseUrl, apiKey: apiKey.trim(), op: "probe" } }),
              "probe",
            ) as LtProbe);
      setProbe(next);
      setSource((current) =>
        current === "auto" || next.languages.some((language) => language.code === current)
          ? current
          : "auto",
      );
      setTarget((current) => {
        if (next.languages.some((language) => language.code === current)) return current;
        return next.languages.find((language) => language.code === "ru")?.code ?? next.languages[0].code;
      });
      setNotice(
        `${next.languages.length} ${plural(next.languages.length, "язык", "языка", "языков")} с сервера. Модели, которые не установлены, здесь не появятся.${
          next.settings.keyRequired && !apiKey.trim() ? " Этот сервер требует ключ API." : ""
        }`,
      );
    } catch (caught) {
      setProbe(null);
      setError(caught instanceof Error ? caught.message : "Не удалось подключиться.");
    } finally {
      setBusy(null);
    }
  }

  async function runTranslate() {
    if (!probe || busy || overLimit || !draft.trim()) return;
    setError("");
    setBusy("translate");
    try {
      const input = {
        baseUrl: probe.baseUrl || baseUrl,
        apiKey: apiKey.trim(),
        q: draft,
        source,
        target,
        format: "text" as const,
        alternatives: probe.settings.suggestions ? 3 : 0,
      };
      const result =
        channel === "browser"
          ? await translateBrowser(input)
          : (unwrap(
              await relay({
                data: { ...input, op: "translate" },
              }),
              "translation",
            ) as Awaited<ReturnType<typeof translateBrowser>>);
      setTranslated(result.translatedText);
      setAlternatives(result.alternatives.filter((item) => item !== result.translatedText));
      setDetected(result.detected ?? null);
      const item: HistoryItem = {
        id: `${Date.now()}`,
        source,
        target,
        q: draft,
        translated: result.translatedText,
        at: Date.now(),
      };
      setHistory((current) => [item, ...current.filter((row) => row.q !== draft || row.target !== target)].slice(0, 12));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Перевод не выполнен.");
    } finally {
      setBusy(null);
    }
  }

  async function runDetect() {
    if (!probe || !draft.trim() || busy) return;
    setError("");
    setBusy("detect");
    try {
      const code =
        channel === "browser"
          ? await detectBrowser(probe.baseUrl || baseUrl, apiKey.trim(), draft)
          : (unwrap(
              await relay({
                data: { baseUrl: probe.baseUrl || baseUrl, apiKey: apiKey.trim(), op: "detect", q: draft },
              }),
              "detected",
            ) as string | null);
      if (!code) {
        setError("Сервер не смог определить язык.");
        return;
      }
      setDetected(code);
      if (probe.languages.some((language) => language.code === code)) setSource(code);
      else setNotice(`Сервер видит язык «${code}», но такой модели в списке нет.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Не удалось определить язык.");
    } finally {
      setBusy(null);
    }
  }

  function swap() {
    setError("");
    if (source === "auto") {
      if (!detected || !probe?.languages.some((language) => language.code === detected)) {
        setError("Сначала узнайте язык оригинала — «определить» нельзя поменять местами.");
        return;
      }
      if (detected === target) {
        setError("Оригинал и перевод уже на одном языке.");
        return;
      }
      const from = detected;
      setSource(target);
      setTarget(from);
    } else {
      setSource(target);
      setTarget(source);
    }
    if (translated) {
      setDraft(translated);
      setTranslated(draft);
    }
    setAlternatives([]);
    setDetected(null);
  }

  function onFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setMode("file");
    setIncoming(file);
  }

  const translatePieces = useCallback(
    async (pieces: string[]) => {
      if (!probe) throw new Error("Сначала подключите сервер.");
      const input = {
        baseUrl: probe.baseUrl || baseUrl,
        apiKey: apiKey.trim(),
        pieces,
        source,
        target,
      };
      if (channel === "browser") return translatePiecesBrowser(input);
      const result = await relay({ data: { ...input, op: "translate" } });
      if (!result.ok) throw new Error(result.error);
      if (!("pieces" in result)) throw new Error("Пустой ответ сервера.");
      return result.pieces;
    },
    [apiKey, baseUrl, channel, probe, relay, source, target],
  );

  const consumeIncoming = useCallback(() => setIncoming(null), []);

  const statusLabel = busy === "probe" ? "Соединение" : probe ? "На связи" : "Нет сервера";

  return (
    <div className="min-h-screen bg-paper text-ink">
      <div className="h-1 bg-copper" />
      <header className="border-b border-line">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <img
                src="/pineapple-mascot.svg"
                alt="Ананасик — талисман LibreTranslate"
                className="size-16 shrink-0 drop-shadow-sm sm:size-20"
                width="80"
                height="80"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold tracking-widest text-copper uppercase">Переводим вместе</p>
                <h1 className="mt-1 font-serif text-4xl leading-none text-ink sm:text-5xl">LibreTranslate</h1>
                <p className="mt-1 text-sm text-muted">Твой переводчик с Ананасиком 🍍</p>
              </div>
            </div>
            <p
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm ${
                probe ? "bg-ink text-paper" : "bg-sheet text-muted shadow-card"
              }`}
            >
              <span className={`size-1.5 rounded-full ${probe ? "bg-copper" : "bg-line"}`} />
              {statusLabel}
            </p>
          </div>
          <p className="max-w-3xl text-base leading-relaxed text-muted">
            Движок устанавливается отдельно. В поле ниже — только адрес сервера с HTTPS.
            Самостоятельно размещённый LibreTranslate использует Argos Translate как локальный
            движок и может работать без внешнего API. Набор языков зависит от установленных моделей.
            Документ на вкладке «Файл» скачивается в том же формате и на этом сайте не хранится.
          </p>

          <form onSubmit={(event) => void connect(event)} className="grid gap-3">
            <label className="grid gap-1.5">
              <span className="text-sm font-medium">Адрес сервера</span>
              <span className="relative block">
                <Server className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                <input
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="https://libretranslate-engine-lina.onrender.com"
                  className={`${fieldClass} pl-10 font-mono text-sm`}
                  aria-describedby="url-help"
                />
              </span>
            </label>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <label className="grid gap-1.5">
                <span className="text-sm font-medium">Ключ API, если сервер его требует</span>
                <span className="relative block">
                  <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                  <input
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    type={showKey ? "text" : "password"}
                    autoComplete="off"
                    placeholder="не обязателен"
                    className={`${fieldClass} pr-24 pl-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((value) => !value)}
                    className="absolute top-1/2 right-2 -translate-y-1/2 px-2 py-1 text-sm text-muted"
                  >
                    {showKey ? "Скрыть" : "Показать"}
                  </button>
                </span>
              </label>
              <fieldset className="grid gap-1.5">
                <legend className="text-sm font-medium">Канал запроса</legend>
                <div className="grid h-12 grid-cols-2 rounded-control border border-line bg-sheet p-1 shadow-card">
                  {(
                    [
                      ["relay", "Через приложение"],
                      ["browser", "Из браузера"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={channel === value}
                      onClick={() => setChannel(value)}
                      className={`rounded-inset text-sm font-medium ${
                        channel === value ? "bg-ink text-paper" : "text-muted"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
            <p id="url-help" className="text-sm leading-relaxed text-muted">
              {channel === "browser" ? (
                <>
                  Запрос идёт прямо из браузера. Сервер должен разрешать CORS с домена приложения
                  {origin ? <> — сейчас это {origin}</> : null}.
                </>
              ) : (
                <>
                  Запрос выполняет это приложение и сразу отдаёт его вашему LibreTranslate. CORS при
                  таком канале не нужен. Ключ хранится только в этом браузере.
                </>
              )}
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="submit"
                disabled={busy === "probe" || !baseUrl.trim()}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-control bg-copper px-5 text-base font-semibold text-paper transition-colors hover:bg-copper-ink disabled:opacity-50"
              >
                {busy === "probe" ? <LoaderCircle className="size-4 animate-spin" /> : <Languages className="size-4" />}
                Подключить и загрузить языки
              </button>
              {origin ? (
                <button
                  type="button"
                  onClick={() => void copy(origin, "origin")}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-control px-3 text-sm text-muted"
                >
                  {copied === "origin" ? <Check className="size-4 text-copper" /> : <Copy className="size-4" />}
                  <span className="truncate font-mono">{origin}</span>
                </button>
              ) : null}
            </div>
          </form>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="grid h-12 grid-cols-2 rounded-control border border-line bg-sheet p-1 shadow-card sm:max-w-xs">
          {(
            [
              ["file", "Файл"],
              ["text", "Текст"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={`rounded-inset text-sm font-medium ${mode === value ? "bg-ink text-paper" : "text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {error ? (
          <p role="alert" className="rounded-card border border-line bg-sheet px-4 py-3 text-sm leading-relaxed text-copper-ink shadow-card">
            {error}
          </p>
        ) : null}
        {notice && !error ? (
          <p className="rounded-card bg-sheet px-4 py-3 text-sm leading-relaxed text-ink shadow-card">{notice}</p>
        ) : null}

        {mode === "file" ? (
          <FileDesk
            languages={probe?.languages ?? []}
            source={source}
            target={target}
            onSource={setSource}
            onTarget={setTarget}
            charLimit={limit}
            ready={Boolean(probe)}
            translatePieces={translatePieces}
            incoming={incoming}
            onIncomingConsumed={consumeIncoming}
          />
        ) : (
        <>
        <section className="grid gap-4 lg:grid-cols-2 lg:gap-5" aria-label="Перевод">
          <article className="flex min-w-0 flex-col gap-3 rounded-card bg-sheet p-3 shadow-card sm:p-4">
            <div className="flex items-end justify-between gap-3">
              <label className="grid min-w-0 flex-1 gap-1.5">
                <span className="text-sm font-medium">Оригинал</span>
                <select
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  disabled={!probe}
                  className={fieldClass}
                >
                  <option value="auto">Определить язык</option>
                  {probe?.languages.map((language) => (
                    <option key={language.code} value={language.code}>
                      {languageLabel(language.code, language.name)} · {language.code}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => void runDetect()}
                disabled={!probe || !draft.trim() || Boolean(busy)}
                className="h-12 shrink-0 rounded-control px-3 text-sm font-medium text-copper-ink disabled:opacity-40"
              >
                {busy === "detect" ? "…" : "Узнать"}
              </button>
            </div>
            <label
              className="grid gap-2"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                onFile(event.dataTransfer.files[0]);
              }}
            >
              <span className="sr-only">Текст для перевода</span>
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Напишите текст. Документ любого размера откройте на вкладке «Файл»."
                className="min-h-48 w-full resize-y rounded-control border border-line bg-paper px-3 py-3 font-serif text-lg leading-relaxed text-ink placeholder:font-sans placeholder:text-base placeholder:text-muted/80"
              />
            </label>
            <div className="flex items-center justify-between gap-3 text-sm text-muted">
              <span className="tabular-nums">
                {draft.length}
                {limit > 0 ? ` / ${limit}` : ""}
                {overLimit ? " — длиннее лимита сервера" : ""}
              </span>
              <button type="button" onClick={() => setDraft("")} className="inline-flex items-center gap-1 py-2">
                <Trash2 className="size-3.5" />
                Очистить
              </button>
            </div>
          </article>

          <article className="flex min-w-0 flex-col gap-3 rounded-card bg-sheet p-3 shadow-card sm:p-4">
            <div className="flex items-end justify-between gap-3">
              <label className="grid min-w-0 flex-1 gap-1.5">
                <span className="text-sm font-medium">Перевод</span>
                <select
                  value={target}
                  onChange={(event) => setTarget(event.target.value)}
                  disabled={!probe}
                  className={fieldClass}
                >
                  {(probe?.languages ?? [{ code: "ru", name: "Russian", targets: [] }]).map((language) => (
                    <option key={language.code} value={language.code}>
                      {languageLabel(language.code, language.name)} · {language.code}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={swap}
                disabled={!probe}
                aria-label="Поменять языки местами"
                className="inline-flex size-12 shrink-0 items-center justify-center rounded-control border border-line text-ink disabled:opacity-40"
              >
                <ArrowLeftRight className="size-4" />
              </button>
            </div>
            <div
              aria-live="polite"
              className="min-h-48 rounded-control border border-line bg-paper px-3 py-3 font-serif text-lg leading-relaxed break-words whitespace-pre-wrap"
            >
              {translated ? (
                translated
              ) : (
                <span className="font-sans text-base text-muted">
                  {probe
                    ? "Нажмите «Перевести». Сочетание Ctrl или ⌘ и Enter тоже сработает."
                    : "Сначала подключите сервер — языки подставятся из его моделей."}
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 text-sm text-muted">
              <span className="min-w-0 truncate">
                {detected ? `Определён: ${languageLabel(detected)}` : note || "Argos, без внешнего API"}
              </span>
              <button
                type="button"
                disabled={!translated}
                onClick={() => void copy(translated, "out")}
                className="inline-flex items-center gap-1 py-2 disabled:opacity-40"
              >
                {copied === "out" ? <Check className="size-3.5 text-copper" /> : <Copy className="size-3.5" />}
                {copied === "out" ? "Скопировано" : "Копировать"}
              </button>
            </div>
          </article>
        </section>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => void runTranslate()}
            disabled={!probe || Boolean(busy) || !draft.trim() || overLimit || source === target}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-control bg-ink px-6 text-base font-semibold text-paper disabled:opacity-40"
          >
            {busy === "translate" ? <LoaderCircle className="size-4 animate-spin" /> : null}
            Перевести
          </button>
          <p className="text-sm text-muted">{note}</p>
        </div>

        {alternatives.length > 0 ? (
          <section className="grid gap-2">
            <h2 className="text-sm font-medium">Другие варианты</h2>
            <ul className="grid gap-2">
              {alternatives.map((item) => (
                <li key={item}>
                  <button
                    type="button"
                    onClick={() => setTranslated(item)}
                    className="w-full rounded-control border border-line bg-sheet px-3 py-3 text-left font-serif text-base leading-relaxed break-words"
                  >
                    {item}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        </>
        )}

        {probe ? (
          <section className="grid gap-3">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-serif text-2xl">Модели на сервере</h2>
              <p className="text-sm text-muted tabular-nums">
                {probe.languages.length} яз. · {directions} напр.
              </p>
            </div>
            <ul className="flex flex-wrap gap-2">
              {probe.languages.map((language) => (
                <li key={language.code}>
                  <button
                    type="button"
                    onClick={() => setSource(language.code)}
                    className={`rounded-full border px-3 py-2 text-sm ${
                      source === language.code
                        ? "border-ink bg-ink text-paper"
                        : "border-line bg-sheet text-ink"
                    }`}
                  >
                    {languageLabel(language.code, language.name)}
                    <span className="text-xs opacity-70"> {language.targets.length}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-sm leading-relaxed text-muted">
              Число на кнопке — сколько направлений установлено из этого языка. Если нужного языка нет,
              его модель не загружена: добавьте код в LT_LOAD_ONLY и перезапустите движок.
            </p>
          </section>
        ) : null}

        {mode === "text" && history.length > 0 ? (
          <section className="grid gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-2xl">Недавние</h2>
              <button type="button" onClick={() => setHistory([])} className="text-sm text-muted">
                Очистить
              </button>
            </div>
            <ul className="grid gap-2">
              {history.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("text");
                      setSource(item.source);
                      setTarget(item.target);
                      setDraft(item.q);
                      setTranslated(item.translated);
                      setAlternatives([]);
                    }}
                    className="grid w-full gap-1 rounded-card bg-sheet px-4 py-3 text-left shadow-card"
                  >
                    <span className="text-xs tracking-wide text-muted uppercase">
                      {item.source} → {item.target}
                    </span>
                    <span className="truncate font-serif text-base">{item.q}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <details className="rounded-card bg-sheet shadow-card">
          <summary className="cursor-pointer list-none px-4 py-4 text-base font-medium sm:px-5">
            <span className="flex items-center justify-between gap-3">
              Как поставить движок
              <FileText className="size-4 text-muted" />
            </span>
          </summary>
          <div className="grid gap-4 border-t border-line px-4 py-4 text-sm leading-relaxed text-muted sm:px-5">
            <ol className="grid list-decimal gap-3 pl-5">
              <li>
                Установите LibreTranslate отдельно от этого приложения, удобнее всего образом Docker.
                Не качайте все модели: флаг <span className="font-mono text-ink">LT_LOAD_ONLY</span> берёт
                только нужные коды, например <span className="font-mono text-ink">en,ru</span>.
              </li>
              <li>
                Движок внутри — Argos Translate. Он переводит локально и не ходит во внешний API. Откройте
                его через обратный прокси с HTTPS и вставьте этот адрес в поле выше.
              </li>
              <li>
                Если выбран канал «Из браузера», сервер должен разрешать CORS-запросы с домена приложения
                {origin ? <span className="font-mono text-ink"> {origin}</span> : null}. Канал «Через
                приложение» этого не требует.
              </li>
            </ol>
            <pre className="overflow-x-auto rounded-control bg-ink p-4 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-paper">
              {SETUP_SNIPPET}
            </pre>
            <button
              type="button"
              onClick={() => void copy(SETUP_SNIPPET, "setup")}
              className="inline-flex h-11 w-fit items-center gap-2 text-sm font-medium text-copper-ink"
            >
              {copied === "setup" ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied === "setup" ? "Команда скопирована" : "Скопировать команду"}
            </button>
          </div>
        </details>
      </main>
    </div>
  );
}

function plural(count: number, one: string, few: string, many: string): string {
  const n = Math.abs(count) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return many;
  if (n1 > 1 && n1 < 5) return few;
  if (n1 === 1) return one;
  return many;
}
