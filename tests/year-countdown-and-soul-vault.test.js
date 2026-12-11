"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

test("the 2027 home countdown renders four real time units and is cached with the app shell", () => {
  const html = read("index.html");
  const js = read("year-countdown.js");
  const css = read("year-countdown.css");
  const worker = read("service-worker.js");
  assert.match(html, /id="yearCountdown"[^>]*data-target-year="2027"/);
  for (const unit of ["days", "hours", "minutes", "seconds"]) {
    assert.match(html, new RegExp(`data-countdown-unit="${unit}"`));
    assert.match(js, new RegExp(`"${unit}"`));
  }
  assert.match(js, /new Date\(targetYear, 0, 1/);
  assert.match(js, /setInterval\(render, 1000\)/);
  assert.match(css, /year-countdown__tile--days/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(worker, /year-countdown\.js/);
  assert.match(worker, /year-countdown\.css/);
});

test("the second hidden vault is long-press only and ships ciphertext, not readable message text", () => {
  const html = read("index.html");
  const app = read("app.js");
  const payload = read("soul-dedication.enc.json");
  const parsed = JSON.parse(payload);
  assert.match(html, /id="soulVaultTrigger"/);
  assert.match(html, /اضغط مطولًا/);
  assert.match(app, /SOUL_DEDICATION_PAYLOAD_URL = "\/soul-dedication\.enc\.json"/);
  assert.match(app, /openDedicationLetter\("soul"\)/);
  assert.match(app, /activeDedicationVault === "soul" \? SOUL_DEDICATION_PAYLOAD_URL/);
  assert.deepEqual(Object.keys(parsed).sort(), ["alg", "data", "iterations", "iv", "kdf", "salt", "v"]);
  assert.doesNotMatch(payload, /[\u0600-\u06FF]/u);
  assert.match(read("service-worker.js"), /"\/soul-dedication\.enc\.json"/);
});

test("the family and soul encrypted messages are excluded from offline caches", () => {
  const worker = read("service-worker.js");
  assert.match(worker, /"\/dedication-letter\.enc\.json"/);
  assert.match(worker, /"\/soul-dedication\.enc\.json"/);
  assert.match(worker, /NEVER_CACHE_PATHS/);
});
