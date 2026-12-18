"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { _test: preview } = require("../api/link-check");
const cards = require("../link-cards");
const search = require("../api/_websearch");

test("preview extracts bounded text and only same-host HTTPS images", () => {
  const html = `<title>Fallback</title><meta content="A &amp; B" property="og:title"><meta name='description' content='Useful description'><meta property="og:image" content="/cover.png">`;
  assert.deepEqual(preview.extractMetadata(html, "https://example.org/page"), {
    title: "A & B", description: "Useful description", image: "https://example.org/cover.png"
  });
  assert.equal(preview.extractMetadata('<meta property="og:image" content="http://127.0.0.1/private">', 'https://example.org/').image, undefined);
  assert.equal(preview.extractMetadata('<meta property="og:image" content="https://other.example/img">', 'https://example.org/').image, undefined);
  assert.equal(preview.parseSafeUrl("https://name:pass@example.org/").ok, false);
  assert.equal(preview.isPrivateAddress("ff02::1"), true);
});

test("cards preserve escaping and provide a place for preview text", () => {
  const html = cards.renderLinkCard("https://example.org/page", "<script>alert(1)</script>");
  assert.match(html, /data-link-description/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("web search combines independent engines and de-duplicates results", async () => {
  const original = global.fetch;
  global.fetch = async url => ({ ok: true, text: async () => {
    if (url.includes("duckduckgo")) return '<a rel="nofollow" href="https://one.example/a">First</a>';
    if (url.includes("mojeek")) return '<a class="ob" href="https://two.example/b">Second</a>';
    return '<li class="b_algo"><h2><a href="https://one.example/a">Duplicate</a></h2><p>Snippet</p></li>';
  }});
  try {
    const result = await search.searchWeb("test query");
    assert.equal(result.ok, true);
    assert.deepEqual(result.results.map(item => item.url), ["https://one.example/a", "https://two.example/b"]);
    assert.match(result.source, /duckduckgo.*mojeek.*bing/);
    assert.match(search.buildSearchContext(result), /بيانات غير موثوقة/);
  } finally { global.fetch = original; }
});
