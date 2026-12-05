function abortError(): Error {
  const error = new Error("Перевод остановлен.");
  error.name = "AbortError";
  return error;
}

function splitPhrase(text: string, budget: number): string[] {
  if (text.length <= budget) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > budget) {
    let cut = rest.lastIndexOf(" ", budget);
    if (cut < budget * 0.4) cut = budget;
    const piece = rest.slice(0, cut).trim();
    if (piece) parts.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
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

export async function translatePhrases(
  phrases: string[],
  charLimit: number,
  translatePieces: (pieces: string[]) => Promise<string[]>,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const unique = [...new Set(phrases)];
  const budget = charLimit > 0 ? Math.min(Math.max(charLimit, 1), 3500) : 3500;
  const jobs = unique.map((key) => ({ key, parts: splitPhrase(key, budget) }));
  const flat: Array<{ key: string; index: number; text: string }> = [];
  const translatedParts = new Map<string, string[]>();
  for (const job of jobs) {
    translatedParts.set(job.key, new Array(job.parts.length));
    job.parts.forEach((text, index) => flat.push({ key: job.key, index, text }));
  }
  const batches = pack(flat, budget);
  let done = 0;
  let allowBatch = true;
  onProgress(0, flat.length);

  await pool(batches, 2, async (batch) => {
    if (signal.aborted) throw abortError();
    const texts = batch.map((item) => item.text);
    let results: string[] | null = null;
    if (allowBatch && texts.length > 1) {
      try {
        const got = await translatePieces(texts);
        if (got.length === texts.length && got.every((item) => item.trim())) results = got;
        else allowBatch = false;
      } catch {
        allowBatch = false;
      }
    }
    if (!results) {
      results = [];
      for (const text of texts) {
        if (signal.aborted) throw abortError();
        const got = await translatePieces([text]);
        const value = got[0]?.replace(/\s+/g, " ").trim();
        if (!value) throw new Error("Сервер вернул пустой фрагмент.");
        results.push(value);
      }
    }
    const ready = (results ?? []).map((item) => item.replace(/\s+/g, " ").trim());
    if (ready.length !== batch.length || ready.some((item) => !item)) {
      throw new Error("Сервер вернул пустой фрагмент.");
    }
    batch.forEach((item, index) => {
      const parts = translatedParts.get(item.key);
      if (!parts) throw new Error("Не все фрагменты переведены.");
      parts[item.index] = ready[index];
    });
    done += batch.length;
    onProgress(done, flat.length);
  });

  const dict = new Map<string, string>();
  for (const job of jobs) {
    const parts = translatedParts.get(job.key) ?? [];
    if (parts.some((part) => !part)) throw new Error("Не все фрагменты переведены.");
    dict.set(job.key, parts.join(" "));
  }
  return dict;
}
