function abortError(): Error {
  const error = new Error("Перевод остановлен.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

type PhrasePart = { text: string; separator: string };

function splitPhrase(text: string, budget: number): PhrasePart[] {
  if (text.length <= budget) return [{ text, separator: "" }];
  const parts: PhrasePart[] = [];
  let rest = text;
  while (rest.length > budget) {
    const window = rest.slice(0, budget + 1);
    let contentEnd = -1;
    let separatorEnd = -1;

    // Prefer paragraph and line boundaries. Keep each original separator
    // outside the provider request so reconstruction preserves whitespace.
    for (const separator of ["\n\n", "\n", ". ", "! ", "? ", "; ", ", ", " "]) {
      const candidate = window.lastIndexOf(separator);
      if (candidate <= Math.floor(budget * 0.4)) continue;
      if (separator === ". " || separator === "! " || separator === "? " || separator === "; " || separator === ", ") {
        contentEnd = candidate + 1;
        separatorEnd = candidate + separator.length;
      } else {
        contentEnd = candidate;
        separatorEnd = candidate + separator.length;
      }
      break;
    }

    if (contentEnd < 1) {
      contentEnd = budget;
      separatorEnd = budget;
    }
    const piece = rest.slice(0, contentEnd);
    const separator = rest.slice(contentEnd, separatorEnd);
    if (piece) parts.push({ text: piece, separator });
    rest = rest.slice(separatorEnd);
  }
  if (rest) parts.push({ text: rest, separator: "" });
  if (parts.map((part) => part.text + part.separator).join("") !== text) {
    throw new Error("Не удалось сохранить исходные границы фрагментов.");
  }
  return parts;
}

function pack<T extends { text: string }>(items: T[], budget: number): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const item of items) {
    const next = item.text.length + 1;
    if (current.length >= 8 || (current.length > 0 && size + next > budget)) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += next;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

async function pool<T>(items: T[], width: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  let failed = false;
  const workers = Array.from({ length: Math.min(width, items.length) }, async () => {
    while (!failed && cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        await fn(items[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  });
  await Promise.all(workers);
}

async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  throwIfAborted(signal);
}

async function translateWithRecovery(
  texts: string[],
  translatePieces: (pieces: string[]) => Promise<string[]>,
  signal: AbortSignal,
  attempt = 0,
): Promise<string[]> {
  throwIfAborted(signal);
  try {
    const result = await translatePieces(texts);
    throwIfAborted(signal);
    if (!Array.isArray(result) || result.length !== texts.length ||
        result.some((value) => typeof value !== "string" || !value.trim())) {
      throw new Error("Сервер вернул неполный или пустой фрагмент.");
    }
    return result.map((value) => value.trim());
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    if (texts.length > 1) {
      const middle = Math.ceil(texts.length / 2);
      const left = await translateWithRecovery(texts.slice(0, middle), translatePieces, signal);
      const right = await translateWithRecovery(texts.slice(middle), translatePieces, signal);
      return [...left, ...right];
    }
    if (attempt < 2) {
      await delay(300 * (attempt + 1), signal);
      return translateWithRecovery(texts, translatePieces, signal, attempt + 1);
    }
    throw error instanceof Error ? error : new Error("Не удалось перевести фрагмент.");
  }
}

export async function translatePhrases(
  phrases: string[],
  charLimit: number,
  translatePieces: (pieces: string[]) => Promise<string[]>,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  if (!Array.isArray(phrases) || typeof translatePieces !== "function") {
    throw new TypeError("Некорректные данные для перевода.");
  }
  throwIfAborted(signal);
  const unique = [...new Set(phrases)];
  const budget = charLimit > 0 ? Math.min(Math.max(charLimit, 1), 3500) : 3500;
  const jobs = unique.map((key) => ({ key, parts: splitPhrase(key, budget) }));
  const flat: Array<{ key: string; index: number; text: string }> = [];
  const translatedParts = new Map<string, string[]>();
  for (const job of jobs) {
    translatedParts.set(job.key, new Array(job.parts.length));
    job.parts.forEach((part, index) => flat.push({ key: job.key, index, text: part.text }));
  }
  const batches = pack(flat, budget);
  let done = 0;
  onProgress(0, flat.length);

  await pool(batches, 2, async (batch) => {
    throwIfAborted(signal);
    const texts = batch.map((item) => item.text);
    const results = await translateWithRecovery(texts, translatePieces, signal);
    if (results.length !== batch.length) throw new Error("Количество переводов не совпало с количеством исходных фрагментов.");
    batch.forEach((item, index) => {
      const parts = translatedParts.get(item.key);
      if (!parts) throw new Error("Не все фрагменты переведены.");
      parts[item.index] = results[index];
    });
    done += batch.length;
    onProgress(done, flat.length);
  });

  const dict = new Map<string, string>();
  for (const job of jobs) {
    const parts = translatedParts.get(job.key) ?? [];
    if (parts.length !== job.parts.length || parts.some((part) => !part)) {
      throw new Error("Не все фрагменты переведены. Исходный файл не изменён.");
    }
    const rebuilt = parts.map((part, index) => part + job.parts[index].separator).join("");
    dict.set(job.key, rebuilt);
  }
  if (dict.size !== unique.length) throw new Error("Проверка полноты перевода не пройдена.");
  return dict;
}
