"use strict";

/* ===========================================================================
   Aso AI (آسو إي آي) — Web search + Link cards tests
   يتحقق من:
   1) تحليل أمان الروابط (بطاقات الروابط): بروتوكول، نطاقات مشبوهة، حيل تصيّد.
   2) بناء بطاقة الرابط واستبدال الروابط في النصوص دون لمس كتل الكود.
   3) محللات محركات البحث (DuckDuckGo / Mojeek / Bing) على صفحات ثابتة.
   4) حماية SSRF في /api/link-check (منع الشبكات الداخلية).
   5) حقن نتائج البحث في رسائل المحادثة على الخادم.
   =========================================================================== */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

const linkCards = require("../link-cards.js");
const websearch = require("../api/_websearch.js");
const linkCheck = require("../api/link-check.js");
const chatHandler = require("../api/chat.js");

/* ===================== 1) تحليل أمان الروابط ===================== */

test("analyzeUrl flags dangerous and suspicious links and trusts known domains", () => {
  const safe = linkCards.analyzeUrl("https://quran.com/al-baqarah");
  assert.equal(safe.ok, true);
  assert.equal(safe.level, "trusted");
  assert.equal(safe.domain, "quran.com");

  const neutral = linkCards.analyzeUrl("https://example-shop.example/page");
  assert.equal(neutral.ok, true);
  assert.ok(["ok", "caution"].includes(neutral.level));

  const jsUrl = linkCards.analyzeUrl("javascript:alert(1)");
  assert.equal(jsUrl.ok, false);
  assert.equal(jsUrl.level, "danger");

  const ipUrl = linkCards.analyzeUrl("http://192.168.1.10/admin");
  assert.ok(ipUrl.reasons.some((r) => r.includes("IP")));
  assert.ok(["caution", "danger"].includes(ipUrl.level));

  const phish = linkCards.analyzeUrl("https://google.com@evil-example.tk/login");
  assert.ok(phish.reasons.length > 0);
  assert.ok(["caution", "danger"].includes(phish.level));

  const weirdPort = linkCards.analyzeUrl("https://example.com:8442/x");
  assert.ok(weirdPort.reasons.some((r) => r.includes("منفذ")));

  assert.equal(linkCards.analyzeUrl("not a url").level, "danger");
  assert.equal(linkCards.analyzeUrl("").level, "danger");
});

test("renderLinkCard builds safe cards: no href for dangerous links", () => {
  const good = linkCards.renderLinkCard("https://github.com/y5747m-gif", "مستودعي");
  assert.match(good, /class="aso-link-card/);
  assert.match(good, /href="https:\/\/github\.com\/y5747m-gif"/);
  assert.match(good, /rel="noopener noreferrer nofollow"/);
  assert.match(good, /مستودعي/);

  const bad = linkCards.renderLinkCard("javascript:alert(1)", "مشبوه");
  assert.doesNotMatch(bad, /href=/);
  assert.match(bad, /is-danger/);
});

test("replaceLinksWithCards converts links and keeps code blocks intact", () => {
  const html =
    "<p>راجع هذا الموقع https://quran.com/ هنا</p>" +
    "<p>وأيضًا [صفحة مفيدة](https://sunnah.com/bukhari:1)</p>" +
    "<pre><code>curl https://api.example.com/data</code></pre>" +
    "<code>https://inline.example.com</code>";

  const out = linkCards.replaceLinksWithCards(html);

  // البطاقات أُنشئت للرابطين الظاهرين
  assert.equal((out.match(/class="aso-link-card /g) || []).length, 2);
  assert.match(out, /quran\.com/);
  assert.match(out, /sunnah\.com/);
  assert.match(out, /صفحة مفيدة/);

  // كتل الكود لم تُمس
  assert.match(out, /<pre><code>curl https:\/\/api\.example\.com\/data<\/code><\/pre>/);
  assert.match(out, /<code>https:\/\/inline\.example\.com<\/code>/);
});

/* ===================== 2) محللات محركات البحث ===================== */

test("search engine parsers extract titles, urls and snippets from fixture HTML", () => {
  const ddgHtml = `
    <table>
      <tr><td><a rel="nofollow" href="https://example.com/article">Example Article</a></td></tr>
      <td class="result-snippet">A useful snippet about the topic.</td>
      <tr><td><a rel="nofollow" href="https://duckduckgo.com/y.js?ad_domain=x">Ad</a></td></tr>
      <tr><td><a rel="nofollow" href="https://site-two.org/page">Second Result</a></td></tr>
      <td class="result-snippet">Another snippet.</td>
    </table>`;
  const ddg = websearch._test.parseDdgLite(ddgHtml);
  assert.equal(ddg.length, 2);
  assert.equal(ddg[0].title, "Example Article");
  assert.equal(ddg[0].url, "https://example.com/article");
  assert.match(ddg[0].snippet, /useful snippet/);
  assert.equal(ddg[1].title, "Second Result");

  const mojeekHtml = `
    <ul>
      <li><a class="ob" href="https://mojeek-result.net/a">Result A</a><p class="s">Snippet A</p></li>
      <li><a class="ob" href="https://mojeek.com/search">internal</a><p class="s">x</p></li>
      <li><a class="ob" href="https://mojeek-result.net/b">Result B</a><p class="s">Snippet B</p></li>
    </ul>`;
  const mojeek = websearch._test.parseMojeek(mojeekHtml);
  assert.ok(mojeek.length >= 2);
  assert.equal(mojeek[0].url, "https://mojeek-result.net/a");

  const bingHtml = `
    <ol>
      <li class="b_algo"><h2><a href="https://bing-result.com/1">Bing Result</a></h2><p>First snippet.</p></li>
      <li class="b_algo"><h2><a href="https://bing-result.com/2">Bing Two</a></h2><p>Second snippet.</p></li>
    </ol>`;
  const bing = websearch._test.parseBing(bingHtml);
  assert.equal(bing.length, 2);
  assert.equal(bing[0].title, "Bing Result");
  assert.equal(bing[0].snippet, "First snippet.");
});

test("buildSearchContext embeds real result links and citation instructions", () => {
  const context = websearch.buildSearchContext({
    ok: true,
    query: "اختبار",
    source: "duckduckgo",
    results: [
      { title: "صفحة أولى", url: "https://example.org/one", snippet: "مقتطف" },
      { title: "صفحة ثانية", url: "https://example.org/two", snippet: "" }
    ]
  });
  assert.match(context, /نتائج بحث حيّة من الإنترنت/);
  assert.match(context, /https:\/\/example\.org\/one/);
  assert.match(context, /https:\/\/example\.org\/two/);
  assert.match(context, /\[عنوان الصفحة\]\(الرابط\)/);
  assert.match(context, /لا تخترع روابط/);

  assert.equal(websearch.buildSearchContext({ ok: false, results: [] }), "");
});

/* ===================== 3) حماية SSRF في فحص الروابط ===================== */

test("link-check blocks internal hosts and unsafe urls", async () => {
  const internals = linkCheck._test;
  assert.equal(internals.isPrivateIPv4("127.0.0.1"), true);
  assert.equal(internals.isPrivateIPv4("10.0.0.5"), true);
  assert.equal(internals.isPrivateIPv4("192.168.1.1"), true);
  assert.equal(internals.isPrivateIPv4("172.16.0.1"), true);
  assert.equal(internals.isPrivateIPv4("169.254.169.254"), true);
  assert.equal(internals.isPrivateIPv4("8.8.8.8"), false);
  assert.equal(internals.isPrivateIPv4("1.1.1.1"), false);

  assert.equal(internals.isPrivateIPv6("::1"), true);
  assert.equal(internals.isPrivateIPv6("fe80::1"), true);
  assert.equal(internals.isPrivateIPv6("::ffff:127.0.0.1"), true);
  assert.equal(internals.isPrivateIPv6("2606:4700:4700::1111"), false);

  const ftp = internals.parseSafeUrl("ftp://example.com/file");
  assert.equal(ftp.ok, false);

  const badPort = internals.parseSafeUrl("https://example.com:22/x");
  assert.equal(badPort.ok, false);

  const okUrl = internals.parseSafeUrl("https://example.com/page");
  assert.equal(okUrl.ok, true);

  const local = await internals.assertPublicHost("localhost");
  assert.equal(local.ok, false);

  const internalIp = await internals.assertPublicHost("169.254.169.254");
  assert.equal(internalIp.ok, false);
});

/* ===================== 4) حقن نتائج البحث في الخادم ===================== */

test("chat injects web context into the latest user message only", () => {
  const { injectWebContext, extractLatestUserText } = chatHandler._test;

  const messages = [
    { role: "user", content: "سؤال قديم" },
    { role: "assistant", content: "رد قديم" },
    { role: "user", content: "ما هو الذكاء الاصطناعي؟" }
  ];

  const query = extractLatestUserText(messages);
  assert.equal(query, "ما هو الذكاء الاصطناعي؟");

  const context = "[نتائج بحث حيّة من الإنترنت]\n1) صفحة\n   الرابط: https://example.org/x";
  const injected = injectWebContext(messages, context);

  assert.match(injected[2].content, /نتائج بحث حيّة/);
  assert.match(injected[2].content, /ما هو الذكاء الاصطناعي؟/);
  assert.doesNotMatch(injected[0].content, /نتائج بحث/);
  assert.doesNotMatch(messages[2].content, /نتائج بحث/, "must not mutate the original messages");

  // سياق فارغ لا يغيّر شيئًا
  const untouched = injectWebContext(messages, "");
  assert.equal(untouched[2].content, "ما هو الذكاء الاصطناعي؟");
});

/* ===================== 5) التوصيل في الواجهة والأصول ===================== */

test("web search and link cards are wired into the frontend and the chat API", () => {
  const indexHtml = readRepoFile("index.html");
  const appJs = readRepoFile("app.js");
  const floatingJs = readRepoFile("floating-assistant.js");
  const chatJs = readRepoFile("api/chat.js");
  const sw = readRepoFile("service-worker.js");
  const assistantHtml = readRepoFile("assistant.html");

  // أصول بطاقات الروابط محمّلة قبل المستهلكين
  assert.match(indexHtml, /<link rel="stylesheet" href="\/link-cards\.css"[^>]*>/);
  assert.match(indexHtml, /<script defer src="\/link-cards\.js"><\/script>/);
  assert.match(assistantHtml, /link-cards\.js/);
  assert.match(sw, /"\/link-cards\.js"/);
  assert.match(sw, /"\/link-cards\.css"/);

  // زر بحث الإنترنت في صندوق الكتابة
  assert.match(indexHtml, /id="webSearchToggle"/);

  // الواجهة تحوّل الروابط إلى بطاقات وتفحصها
  assert.match(appJs, /replaceLinksWithCards/);
  assert.match(appJs, /scheduleLinkChecks/);
  assert.match(appJs, /web: state\.webSearch/);
  assert.match(floatingJs, /replaceLinksWithCards/);

  // الخادم يقبل web ويجري البحث الحيّ
  assert.match(chatJs, /body\.web === true/);
  assert.match(chatJs, /searchWeb\(/);
  assert.match(chatJs, /buildSearchContext\(/);
  assert.match(chatJs, /injectWebContext\(/);

  // فحص الرابط الحيّ متاح أيضًا
  assert.ok(fs.existsSync(path.join(ROOT, "api", "link-check.js")));
  assert.ok(fs.existsSync(path.join(ROOT, "api", "search.js")));
});
