import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { translatePhrases } from "./engine.ts";

describe("translation recovery pipeline", () => {
  it("splits failed batches and preserves the original order", async () => {
    const calls: string[][] = [];
    const result = await translatePhrases(
      ["one", "two", "three"],
      100,
      async (items) => {
        calls.push([...items]);
        if (items.length > 1) throw new Error("batch unavailable");
        return [`ru:${items[0]}`];
      },
      () => {},
      new AbortController().signal,
    );
    assert.deepEqual([...result.values()], ["ru:one", "ru:two", "ru:three"]);
    assert.ok(calls.some((items) => items.length > 1));
    assert.ok(calls.some((items) => items.length === 1));
  });

  it("retries a transient single-fragment failure", async () => {
    let attempts = 0;
    const result = await translatePhrases(
      ["hello"],
      100,
      async (items) => {
        attempts += 1;
        if (attempts === 1) throw new Error("temporary");
        return [`ok:${items[0]}`];
      },
      () => {},
      new AbortController().signal,
    );
    assert.equal(attempts, 2);
    assert.equal(result.get("hello"), "ok:hello");
  });

  it("rejects empty and incomplete provider responses", async () => {
    await assert.rejects(
      translatePhrases(["hello"], 100, async () => [], () => {}, new AbortController().signal),
      /неполный|пустой/i,
    );
  });

  it("deduplicates identical phrases and reports completion", async () => {
    let calls = 0;
    const progress: Array<[number, number]> = [];
    const result = await translatePhrases(
      ["same", "same"],
      100,
      async (items) => { calls += 1; return items.map(() => "одинаково"); },
      (done, total) => progress.push([done, total]),
      new AbortController().signal,
    );
    assert.equal(calls, 1);
    assert.equal(result.size, 1);
    assert.deepEqual(progress.at(-1), [1, 1]);
  });

  it("stops without invoking the provider when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let called = false;
    await assert.rejects(
      translatePhrases(["hello"], 100, async (items) => { called = true; return items; }, () => {}, controller.signal),
      { name: "AbortError" },
    );
    assert.equal(called, false);
  });
});

  it("preserves exact paragraph and line separators across long phrase chunks", async () => {
    const source = "First paragraph.\\n\\nSecond paragraph with several words that must remain in its own paragraph.";
    const result = await translatePhrases(
      [source],
      32,
      async (items) => items.map((item) => item.toUpperCase()),
      () => {},
      new AbortController().signal,
    );
    assert.equal(result.get(source), source.toUpperCase());
  });
