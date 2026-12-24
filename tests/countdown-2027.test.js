"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("2027 prologue ships a complete, code-only cinematic sequence", () => {
  const indexHtml = readRepoFile("index.html");
  const appJs = readRepoFile("app.js");
  const countdownJs = readRepoFile("countdown-2027.js");
  const countdownCss = readRepoFile("countdown-2027.css");
  const logo = readRepoFile("images/logo-2027.svg");

  assert.match(indexHtml, /<link rel="stylesheet" href="\/countdown-2027\.css"[^>]*>/);
  assert.match(indexHtml, /<script defer src="\/countdown-2027\.js"><\/script>/);
  assert.match(indexHtml, /<section class="countdown-experience" id="countdownExperience"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*tabindex="-1"[^>]*hidden>/);

  for (const id of ["countdownExperience", "countdownYear", "countdownCaption", "countdownCopy", "countdownArcProgress", "countdownNodes", "countdownFireworks", "countdownSeal", "countdownSkip", "countdownProgressBar", "countdownAnnouncement", "replayCountdownBtn"]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `index.html must expose #${id}`);
  }

  assert.match(appJs, /function beginCountdownPrologue\(\)/);
  assert.match(appJs, /countdown\.start\(\{ onFinish: releaseWelcomeOverlay \}\)/);
  assert.match(appJs, /function setupCountdownReplay\(\)/);
  assert.match(appJs, /aso_2027_intro_seen/);

  assert.match(countdownJs, /const YEAR_START = 2009;/);
  assert.match(countdownJs, /const YEAR_END = 2027;/);
  assert.match(countdownJs, /const DURATION_MS = 14000;/);
  assert.match(countdownJs, /const YEAR_COUNT = YEAR_SPAN \+ 1;/);
  assert.match(countdownJs, /prefers-reduced-motion/);
  assert.match(countdownJs, /window\.AsoCountdown2027 = \{/);
  assert.match(countdownJs, /spawnBurst/);
  assert.match(countdownJs, /spawnConfetti/);
  assert.match(countdownCss, /@keyframes countdown-seal-draw/);
  assert.match(countdownCss, /@keyframes countdown-node-pulse/);
  assert.match(countdownCss, /@media \(prefers-reduced-motion: reduce\)/);

  // The emblem is a 19-node arc ending in a spark: one node for every year
  // from 2009 through 2027, not a seasonal ornament.
  assert.match(logo, />2027</);
  // The emblem carries the Prism-Star shape, never the brand name as letterforms.
  assert.doesNotMatch(logo, />A S O/);
  // No visible lettering other than the year: every <text> node must be the 2027 numeral.
  const textNodes = logo.match(/<text[^>]*>[\s\S]*?<\/text>/g) || [];
  assert.equal(textNodes.length, 1, "the 2027 seal only letters the year");
  assert.match(textNodes[0], />2027</);
  assert.match(logo, /Prism-Star mini mark/);
  assert.match(logo, /M0 -13 L2\.6 -2\.6 L13 0/);
  assert.match(logo, /aria-labelledby="logo2027Title logo2027Desc"/);

  for (const content of [indexHtml, appJs, countdownJs, countdownCss, logo]) {
    assert.doesNotMatch(content, /christmas|merry christmas|santa|snowman|christmas tree|كريسماس|عيد الميلاد/i);
  }
});

test("2027 prologue assets are part of the service-worker shell", () => {
  const serviceWorker = readRepoFile("service-worker.js");
  assert.match(serviceWorker, /countdown-2027\.css/);
  assert.match(serviceWorker, /countdown-2027\.js/);
  assert.match(serviceWorker, /images\/logo-2027\.svg/);
  assert.match(serviceWorker, /aso-ai-cache-v2027-charcoal-gold-r11/);
  assert.match(serviceWorker, /year-countdown\.css/);
  assert.match(serviceWorker, /year-countdown\.js/);
});
