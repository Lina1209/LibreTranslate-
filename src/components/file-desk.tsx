import { Download, FileUp, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { translateDocument, unsupportedReason } from "@/lib/files/translate-document";
import { languageLabel, type LtLanguage } from "@/lib/lt-shared";

const fieldClass =
  "h-12 w-full min-w-0 rounded-control border border-line bg-sheet px-3 text-base text-ink shadow-card";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} МБ`;
}

export function FileDesk({
  languages,
  source,
  target,
  onSource,
  onTarget,
  charLimit,
  ready,
  translatePieces,
  incoming,
  onIncomingConsumed,
}: {
  languages: LtLanguage[];
  source: string;
  target: string;
  onSource: (code: string) => void;
  onTarget: (code: string) => void;
  charLimit: number;
  ready: boolean;
  translatePieces: (pieces: string[]) => Promise<string[]>;
  incoming: File | null;
  onIncomingConsumed: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [phase, setPhase] = useState<"idle" | "work" | "done">("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [progressStage, setProgressStage] = useState<"read" | "ocr" | "translate">("read");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloadName, setDownloadName] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef("");
  const consumed = useRef<File | null>(null);

  function rememberUrl(next: string) {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = next;
    setDownloadUrl(next);
  }

  function take(next: File) {
    abortRef.current?.abort();
    rememberUrl("");
    setDownloadName("");
    setNote("");
    setProgress({ done: 0, total: 0 });
    setProgressStage("read");
    setPhase("idle");
    setFile(next);
    const reason = next.size === 0 ? "Файл пустой." : unsupportedReason(next.name);
    setError(reason ?? "");
  }

  useEffect(() => {
    if (!incoming || consumed.current === incoming) return;
    consumed.current = incoming;
    take(incoming);
    onIncomingConsumed();
    // The file object is the signal; the callback only clears the parent's handoff.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  async function run() {
    if (!file || !ready || phase === "work" || error) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase("work");
    setError("");
    setNote("");
    setProgress({ done: 0, total: 0 });
    setProgressStage("read");
    rememberUrl("");
    try {
      const result = await translateDocument(
        file,
        source,
        target,
        charLimit,
        translatePieces,
        (done, total) => setProgress({ done, total }),
        controller.signal,
        (stage) => setProgressStage(stage),
      );
      if (controller.signal.aborted) return;
      rememberUrl(URL.createObjectURL(result.blob));
      setDownloadName(result.filename);
      setNote(result.note);
      setPhase("done");
    } catch (caught) {
      if (controller.signal.aborted || (caught instanceof Error && caught.name === "AbortError")) {
        setPhase("idle");
        setNote("Перевод остановлен. Файл не сохранялся.");
        return;
      }
      setPhase("idle");
      setError(caught instanceof Error ? caught.message : "Не удалось перевести файл.");
    }
  }

  function cancel() {
    abortRef.current?.abort();
  }

  const percent = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const blocked = Boolean(error && file && unsupportedReason(file.name));

  return (
    <section className="grid gap-4" aria-label="Перевод файла">
      <label
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          const next = event.dataTransfer.files[0];
          if (next) take(next);
        }}
        className={`grid cursor-pointer gap-2 rounded-card border border-dashed px-4 py-8 text-center shadow-card ${
          dragOver ? "border-copper bg-sheet" : "border-line bg-sheet"
        }`}
      >
        <input
          type="file"
          className="sr-only"
          onChange={(event) => {
            const next = event.target.files?.[0];
            event.target.value = "";
            if (next) take(next);
          }}
        />
        <FileUp className="mx-auto size-6 text-copper" />
        <span className="font-serif text-2xl text-ink">Откройте документ</span>
        <span className="mx-auto max-w-xl text-sm leading-relaxed text-muted">
          PDF, Word, Excel, PowerPoint, ODT, EPUB, HTML, текст, таблица или субтитры. Размер не
          режется: файл живёт в браузере, пока вы не откроете другой.
        </span>
      </label>

      {file ? (
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-card bg-sheet px-4 py-3 shadow-card">
          <p className="min-w-0 font-medium break-all">{file.name}</p>
          <p className="text-sm text-muted tabular-nums">{formatSize(file.size)}</p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-card border border-line bg-sheet px-4 py-3 text-sm leading-relaxed text-copper-ink shadow-card">
          {error}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end">
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">Оригинал</span>
          <select value={source} onChange={(event) => onSource(event.target.value)} disabled={!ready} className={fieldClass}>
            <option value="auto">Определить язык</option>
            {languages.map((language) => (
              <option key={language.code} value={language.code}>
                {languageLabel(language.code, language.name)} · {language.code}
              </option>
            ))}
          </select>
        </label>
        <span className="hidden pb-3 text-center text-sm text-muted sm:block">→</span>
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">Перевод</span>
          <select value={target} onChange={(event) => onTarget(event.target.value)} disabled={!ready} className={fieldClass}>
            {(languages.length > 0 ? languages : [{ code: "ru", name: "Russian", targets: [] }]).map((language) => (
              <option key={language.code} value={language.code}>
                {languageLabel(language.code, language.name)} · {language.code}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={() => void run()}
          disabled={!ready || !file || phase === "work" || blocked || source === target}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-control bg-ink px-6 text-base font-semibold text-paper disabled:opacity-40"
        >
          {phase === "work" ? <LoaderCircle className="size-4 animate-spin" /> : null}
          {ready ? "Перевести файл" : "Сначала подключите сервер"}
        </button>
        {phase === "work" ? (
          <button
            type="button"
            onClick={cancel}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-control px-4 text-sm font-medium text-copper-ink"
          >
            <X className="size-4" />
            Остановить
          </button>
        ) : null}
        {downloadUrl ? (
          <a
            href={downloadUrl}
            download={downloadName}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-control bg-copper px-5 text-base font-semibold text-paper"
          >
            <Download className="size-4" />
            Скачать перевод
          </a>
        ) : null}
      </div>

      {phase === "work" ? (
        <div className="grid gap-2" aria-live="polite">
          <div className="h-1.5 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-copper transition-[width]" style={{ width: `${progress.total ? percent : 12}%` }} />
          </div>
          <p className="text-sm text-muted">
            {progress.total
              ? progressStage === "ocr"
                ? `Распознавание страниц PDF: ${progress.done} из ${progress.total}`
                : `Перевод фрагментов: ${progress.done} из ${progress.total}`
              : progressStage === "ocr"
                ? "Подготавливаю распознавание сканированных страниц PDF…"
                : progressStage === "translate"
                  ? "Подготавливаю перевод…"
                  : "Читаю файл в браузере. На сайт он не отправляется."}
          </p>
        </div>
      ) : null}

      {note ? <p className="text-sm leading-relaxed text-muted">{note}</p> : null}

      <p className="max-w-3xl text-sm leading-relaxed text-muted">
        Виджет Google на сайте переводит только открытую страницу и не собирает новый документ.
        Здесь текст уходит кусками на ваш LibreTranslate, а скачивается файл того же типа: абзацы,
        слайды, ячейки и метки субтитров остаются. Пока не загрузите следующий, перевод можно скачать
        ещё раз. Долго он нигде не хранится.
      </p>
    </section>
  );
}
