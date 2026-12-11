import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { translatePhrases } from "./engine.ts";
import {
  applyCues,
  applyHtml,
  applyJson,
  applyMarkup,
  applyProse,
  applyTable,
  harvestCues,
  harvestHtml,
  harvestJson,
  harvestMarkup,
  harvestProse,
  harvestTable,
  shouldTranslate,
} from "./markup.ts";

const dict = new Map<string, string>([
  ["Hello world", "Привет мир"],
  ["Hello", "Привет"],
  ["world", "мир"],
  ["Title", "Название"],
  ["Keep me", "Оставь меня"],
]);

describe("office markup", () => {
  it("keeps paragraph style and writes the translation into the first run", () => {
    const xml = `<?xml version="1.0"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Hello</w:t></w:r>
      <w:r><w:t xml:space="preserve"> world</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;
    assert.deepEqual(harvestMarkup(xml, "docx"), ["Hello", "world"]);
    const next = applyMarkup(xml, "docx", dict);
    assert.match(next, /w:val="center"/);
    assert.match(next, /<w:b\/>/);
    assert.match(next, /<w:t[^>]*>Привет<\/w:t>/);
    assert.match(next, /<w:t[^>]*> мир<\/w:t>/);
    assert.doesNotMatch(next, />Hello</);
  });

  it("translates slide text and shared cells without touching numbers", () => {
    const slide = `<p:sld><a:p><a:r><a:t>Title</a:t></a:r></a:p><a:p><a:t>12</a:t></a:p></p:sld>`;
    assert.deepEqual(harvestMarkup(slide, "pptx"), ["Title"]);
    assert.match(applyMarkup(slide, "pptx", dict), /Название/);
    assert.match(applyMarkup(slide, "pptx", dict), />12</);

    const cells = `<sst><si><t>Hello world</t></si><si><t>100</t></si></sst>`;
    assert.deepEqual(harvestMarkup(cells, "cell"), ["Hello world"]);
    assert.match(applyMarkup(cells, "cell", dict), /Привет мир/);
  });

  it("translates FB2 paragraphs while preserving XML structure and emphasis", () => {
    const fb2 = `<?xml version="1.0" encoding="UTF-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <body><section><title><p>Title</p></title>
    <p>Hello <emphasis>world</emphasis></p>
    <p>https://example.com/a</p>
    <poem><stanza><v>Hello world</v></stanza></poem>
  </section></body>
</FictionBook>`;
    assert.deepEqual(harvestMarkup(fb2, "fb2"), ["Title", "Hello", "world", "Hello world"]);
    const next = applyMarkup(fb2, "fb2", dict);
    assert.match(next, /<p>Название<\/p>/);
    assert.match(next, /<emphasis>мир<\/emphasis>/);
    assert.match(next, /https:\/\/example\.com\/a/);
    assert.match(next, /<v>Привет мир<\/v>/);
  });

  it("keeps an ODF span and skips links", () => {
    const xml = `<text:p text:style-name="P1">Hello <text:span text:style-name="T1">world</text:span></text:p><text:p>https://example.com/a</text:p>`;
    assert.deepEqual(harvestMarkup(xml, "odf"), ["Hello", "world"]);
    const next = applyMarkup(xml, "odf", dict);
    assert.match(next, /text:style-name="T1"/);
    assert.match(next, />Привет /);
    assert.match(next, /<text:span text:style-name="T1">мир<\/text:span>/);
    assert.match(next, /https:\/\/example.com\/a/);
  });
});

describe("plain files", () => {
  it("keeps subtitle times and html markup", () => {
    const srt = "1\n00:00:01,000 --> 00:00:04,000\nHello world\n\n2\n00:00:05,000 --> 00:00:06,000\n12\n";
    assert.deepEqual(harvestCues(srt), ["Hello world"]);
    const next = applyCues(srt, dict);
    assert.match(next, /00:00:01,000 --> 00:00:04,000\nПривет мир/);
    assert.match(next, /00:00:05,000 --> 00:00:06,000\n12/);

    const html = `<p>Hello <b>world</b></p><script>var Hello = 1;</script>`;
    assert.deepEqual(harvestHtml(html), ["Hello", "world"]);
    const page = applyHtml(html, dict);
    assert.match(page, /<b>мир<\/b>/);
    assert.match(page, /var Hello = 1;/);
  });

  it("keeps csv columns, json keys and prose breaks", () => {
    const csv = `name,note\n"Hello world","Keep me"\n`;
    assert.deepEqual(harvestTable(csv, ","), ["name", "note", "Hello world", "Keep me"]);
    assert.equal(applyTable(csv, ",", dict), `name,note\nПривет мир,Оставь меня\n`);

    const json = `{\n  "title": "Title",\n  "n": 3\n}\n`;
    assert.deepEqual(harvestJson(json), ["Title"]);
    assert.match(applyJson(json, dict), /"title": "Название"/);
    assert.match(applyJson(json, dict), /"n": 3/);

    const prose = "Hello world\n\n12\n";
    assert.deepEqual(harvestProse(prose), ["Hello world"]);
    assert.match(applyProse(prose, dict), /Привет мир\n\n12/);
  });

  it("ignores numbers and addresses", () => {
    assert.equal(shouldTranslate("12"), false);
    assert.equal(shouldTranslate("https://example.com"), false);
    assert.equal(shouldTranslate("Да"), true);
  });
});

describe("translatePhrases", () => {
  it("splits a long line and joins it back", async () => {
    const long = `${"alpha ".repeat(30)}omega`;
    const dict = await translatePhrases(
      [long, "Hello"],
      40,
      async (pieces) => pieces.map((piece) => piece.toUpperCase()),
      () => {},
      new AbortController().signal,
    );
    assert.equal(dict.get("Hello"), "HELLO");
    assert.equal(dict.get(long), long.toUpperCase());
  });
});
