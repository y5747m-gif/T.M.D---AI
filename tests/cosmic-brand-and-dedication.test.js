"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("applies ASO Octopus Arms branding over the biological-darkness abyss theme", () => {
  const indexHtml = readRepoFile("index.html");
  const styleCss = readRepoFile("style.css");
  const appJs = readRepoFile("app.js");
  const chatApi = readRepoFile("api/chat.js");
  const dedicationCss = readRepoFile("dedication.css");
  const faviconSvg = readRepoFile("favicon.svg");
  const logoMonoSvg = readRepoFile("images/logo-mono.svg");
  const manifestJson = JSON.parse(readRepoFile("web.webmanifest"));

  // Bilingual brand presence: ASO Octopus Arms + آسو الأذرع الأخطبوطية
  assert.match(indexHtml, /ASO Octopus Arms/);
  assert.match(indexHtml, /آسو الأذرع الأخطبوطية/);
  assert.match(indexHtml, /cosmic-logo cosmic-logo--sm/);
  assert.match(indexHtml, /cosmic-logo cosmic-logo--hero/);
  assert.match(indexHtml, /data-preset="animated-stars"/);
  assert.doesNotMatch(indexHtml, /mythic-space-layer/i);
  assert.doesNotMatch(indexHtml, /T\.M\.D/);

  // Biological Darkness tokens (zero Spartan crimson)
  assert.match(styleCss, /--color-primary:\s*#19F0C3/i);
  assert.match(styleCss, /--color-secondary:\s*#2BE8D6/i);
  assert.match(styleCss, /\.cosmic-logo--hero/);
  assert.match(styleCss, /\.cosmos-nebula/);
  assert.doesNotMatch(styleCss, /#ff5f6d|#e0554e|#bb3a3f|224,\s*85,\s*78|255,\s*95,\s*109/i);

  assert.match(appJs, /class StarfieldEngine/);
  assert.match(appJs, /tmd_user_bg_settings_v5/);
  assert.match(appJs, /preset:\s*"animated-stars"/);
  assert.match(appJs, /ASO \(آسو الأذرع الأخطبوطية\)/);
  assert.doesNotMatch(appJs, /mythicSigils/);

  assert.match(chatApi, /اسمك الرسمي بالإنجليزية "ASO" وبالعربية "آسو الأذرع الأخطبوطية"/);

  assert.match(dedicationCss, /rgba\(25,\s*240,\s*195/);
  assert.match(dedicationCss, /\.dedication-constellation/);
  assert.doesNotMatch(dedicationCss, /255,\s*95,\s*109/);

  // الشعار الرسمي صار شكلاً هندسيًا خالصًا (Prism-Star) لا حروفًا ولا اسمًا داخله،
  // مع بقاء هوية Aso AI / آسو إي آي في النصوص والعناوين و<title>.
  assert.doesNotMatch(faviconSvg, /<text\b/i, "favicon must be a pure shape without lettering");
  assert.match(faviconSvg, /<svg\b[^>]*viewBox="0 0 100 100"/);
  assert.match(faviconSvg, /Octopus Mark/);
  assert.match(faviconSvg, /#19F0C3|#7CFFB2/i);
  assert.doesNotMatch(logoMonoSvg, /<text\b/i, "mono mark must be a pure shape without lettering");
  assert.match(logoMonoSvg, /viewBox="0 0 100 100"/);

  const logoMarkSvg = readRepoFile("images/logo-mark.svg");
  const logoLockupSvg = readRepoFile("images/logo-lockup.svg");
  assert.doesNotMatch(logoMarkSvg, /<text\b/i, "official mark must not contain a name or letters");
  assert.match(logoMarkSvg, /Prism-Star Mark/);
  assert.match(indexHtml, /premium-brand-mark/);
  assert.match(indexHtml, /octopus-mark\.svg/);
  assert.match(logoLockupSvg, /ASO<tspan[^>]*>Octopus Arms<\/tspan>/);
  assert.match(logoLockupSvg, /آسو الأذرع الأخطبوطية/);

  assert.equal(manifestJson.name, "ASO Octopus Arms — آسو الأذرع الأخطبوطية");
  assert.equal(manifestJson.theme_color, "#0A2230");

  for (const rel of [
    "index.html",
    "style.css",
    "dedication.css",
    "page.css",
    "app.js",
    "floating-assistant.js",
    "eraser-studio.js",
    "pwa.js",
    "service-worker.js",
    "about.html",
    "faq.html",
    "privacy.html",
    "404.html",
    "web.webmanifest",
    "assistant.html",
    "assistant.webmanifest"
  ]) {
    const content = readRepoFile(rel);
    assert.doesNotMatch(content, /sparta/i, `${rel} must not contain SPARTA branding`);
  }

  for (const rel of ["about.html", "faq.html", "privacy.html", "404.html", "assistant.html"]) {
    const content = readRepoFile(rel);
    assert.match(content, /ASO Octopus Arms|ASO\b/);
    assert.match(content, /آسو الأذرع الأخطبوطية/);
  }
});

test("every asset listed in service-worker APP_SHELL exists on disk", () => {
  const sw = readRepoFile("service-worker.js");
  const match = sw.match(/const APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, "APP_SHELL array must exist in service-worker.js");

  const urls = Array.from(match[1].matchAll(/"([^"]+)"/g), (m) => m[1]);
  assert.ok(urls.length >= 20, "APP_SHELL should list core shell assets");

  for (const url of urls) {
    const fileRel = url === "/" ? "index.html" : url.replace(/^\//, "");
    assert.ok(
      fs.existsSync(path.join(ROOT, fileRel)),
      `Precached asset ${url} (${fileRel}) must exist in repository`
    );
  }
});

test("preserves all platform features and public attribution", () => {
  const indexHtml = readRepoFile("index.html");

  for (const requiredId of [
    "starsCanvas",
    "seedanceStudioBackdrop",
    "openEraserStudioBtn",
    "eraserStudioBackdrop",
    "bgCustomizerModalBackdrop",
    "modeWheel",
    "dailyMission",
    "dedicationTrigger",
    "dedicationModalBackdrop"
  ]) {
    assert.match(indexHtml, new RegExp(`id="${requiredId}"`), `index.html must preserve #${requiredId}`);
  }

  assert.match(indexHtml, /ياسين عمرو/);
  assert.match(indexHtml, /video-studio\.js/);
  assert.match(indexHtml, /eraser-studio\.js/);
  assert.match(indexHtml, /floating-assistant\.js/);
  assert.match(indexHtml, /pwa\.js/);
});

test("2027 interface starts directly with the skippable year counter", () => {
  const indexHtml = readRepoFile("index.html");
  const appJs = readRepoFile("app.js");
  assert.doesNotMatch(indexHtml, /id="lightExperience"/);
  for (const id of ["countdownExperience", "countdownSkip", "countdownStep", "countdownRemaining"]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`));
  }
  assert.match(appJs, /sessionStorage\.setItem\("aso_2027_intro_seen"/);
  assert.match(appJs, /beginCountdownPrologue\(\)/);
});

test("family dedication ships only as an encrypted payload and unlocks in the browser", () => {
  const indexHtml = readRepoFile("index.html");
  const appJs = readRepoFile("app.js");
  const lock = readRepoFile("dedication-lock.js");
  const css = readRepoFile("dedication.css");
  const payload = readRepoFile("dedication-letter.enc.json");
  const soulPayload = readRepoFile("soul-dedication.enc.json");
  const envExample = readRepoFile(".env.example");
  const modalStart = indexHtml.indexOf('id="dedicationModalBackdrop"');
  assert.ok(modalStart !== -1, "dedicationModalBackdrop must exist");
  const modalEnd = indexHtml.indexOf('id="developerModalBackdrop"', modalStart);
  const modalHtml = indexHtml.slice(modalStart, modalEnd);

  for (const id of ["dedicationGate", "dedicationPasswordForm", "dedicationPassword", "dedicationLetter"]) {
    assert.match(modalHtml, new RegExp(`id="${id}"`), `family dedication must include #${id}`);
  }
  assert.match(modalHtml, /إلى <span>عيلتي<\/span>/);
  assert.match(indexHtml, /<script defer src="\/dedication-lock\.js"><\/script>\s*<script defer src="\/app\.js">/);
  assert.match(appJs, /DEDICATION_PAYLOAD_URL = "\/dedication-letter\.enc\.json"/);
  assert.match(appJs, /TMDDedicationLock/);
  assert.match(appJs, /SOUL_DEDICATION_PAYLOAD_URL = "\/soul-dedication\.enc\.json"/);
  assert.match(appJs, /fetchAndDecrypt\(payloadUrl/);
  assert.match(indexHtml, /id="soulVaultTrigger"/);
  assert.match(appJs, /setupSoulVaultTrigger\(\)/);
  assert.doesNotMatch(`${appJs}\n${indexHtml}`, /yaseen woy 70/i);
  assert.match(appJs, /node\.textContent = paragraph/);
  assert.match(lock, /AES-256-GCM/);
  assert.match(lock, /PBKDF2/);
  assert.match(lock, /crypto\.subtle|subtleCrypto\(\)/);
  assert.match(lock, /DEFAULT_ITERATIONS = 600000/);
  assert.doesNotMatch(envExample, /FAMILY_LETTER_/);

  const payloadJson = JSON.parse(payload);
  assert.equal(payloadJson.v, 1);
  assert.equal(payloadJson.alg, "AES-256-GCM");
  assert.equal(payloadJson.kdf, "PBKDF2-SHA256");
  assert.ok(payloadJson.iterations >= 100000);
  assert.doesNotMatch(JSON.stringify(payloadJson), /[\u0600-\u06FF]/u, "the payload must not contain readable Arabic");

  const publicAssets = `${indexHtml}\n${appJs}\n${lock}\n${payload}\n${soulPayload}`;
  assert.doesNotMatch(publicAssets, /yaseen woy 80/i);
  for (const privateDetail of [/(?<![\p{L}])منة(?![\p{L}])/u, /إسلام/, /يونس/, /هبة/, /أروى/, /عبد الله/, /١٤ سنة/]) {
    assert.doesNotMatch(publicAssets, privateDetail, "private family details must not ship in public assets");
  }
  assert.match(css, /\.dedication-gate/);
  assert.match(css, /\.family-letter-section/);
  assert.match(css, /prefers-reduced-motion/);
});
