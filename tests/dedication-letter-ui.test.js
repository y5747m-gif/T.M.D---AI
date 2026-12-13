"use strict";

/*
 * Regression coverage for the private family letter ("الرسالة المخفية").
 *
 * Two real bugs used to make the letter look completely dead:
 *
 *  1. index.html never closed #dedicationModalBackdrop, so every dialog that
 *     followed it (developer card, Seedance studio, eraser studio, the lamp
 *     welcome screen, the toast) was parsed as a child of a display:none
 *     backdrop. The letter gate itself could then be laid out inside a
 *     container that was never meant to hold the rest of the page.
 *
 *  2. A successful unlock only flipped the `hidden` property on the gate and
 *     the letter. If anything went wrong on the way (empty payload, missing
 *     backdrop class) the user got a closed gate and no feedback at all.
 *
 * These tests assert the structural invariants and the unlock contract
 * without needing a browser or any dependency.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (relPath) => fs.readFileSync(path.join(ROOT, relPath), "utf8");

function divDepthBefore(html, needle) {
  const needleIndex = html.indexOf(needle);
  assert.notEqual(needleIndex, -1, `missing marker ${needle}`);
  // Measure the depth *outside* the element that carries the marker, i.e.
  // right before the `<tag` that opens it.
  const elementStart = html.lastIndexOf("<", needleIndex);
  assert.ok(elementStart !== -1 && elementStart <= needleIndex, `marker ${needle} is not on an element`);
  const tagPattern = /<div\b[^>]*>|<\/div\s*>/g;
  let depth = 0;
  let match;
  while ((match = tagPattern.exec(html)) && match.index < elementStart) {
    depth += match[0].startsWith("</") ? -1 : 1;
  }
  return depth;
}

test("the private letter modal is closed before the next dialogs (no swallowed page)", () => {
  const html = read("index.html");

  const tagPattern = /<div\b[^>]*>|<\/div\s*>/g;
  let depth = 0;
  let match;
  while ((match = tagPattern.exec(html))) {
    depth += match[0].startsWith("</") ? -1 : 1;
    assert.ok(depth >= 0, `unexpected </div> without a matching <div> at offset ${match.index}`);
  }
  assert.equal(depth, 0, "every <div> in index.html must be closed (the dedication modal was left open)");

  for (const marker of [
    'id="developerModalBackdrop"',
    'id="seedanceStudioBackdrop"',
    'id="eraserStudioBackdrop"',
    'id="countdownExperience"',
    'id="toast"'
  ]) {
    assert.equal(
      divDepthBefore(html, marker),
      0,
      `${marker} must sit at body level, not inside #dedicationModalBackdrop`
    );
  }
});

test("the unlock flow reveals the letter with class and attribute together", () => {
  const appJs = read("app.js");

  const showStart = appJs.indexOf("function showDedicationLetter()");
  const showEnd = appJs.indexOf("function readDedicationAttempts(", showStart);
  assert.ok(showStart !== -1 && showEnd > showStart, "showDedicationLetter() must exist");
  const show = appJs.slice(showStart, showEnd);

  assert.match(show, /dedicationModalBackdrop\?\.classList\.remove\("hidden"\)/);
  assert.match(show, /setDedicationGateVisible\(false\)/);
  assert.match(show, /dedicationLetter\.hidden = false/);
  assert.match(show, /dedicationLetter\.classList\.remove\("hidden"\)/);

  // The submit handler must go through the shared reveal helper and must not
  // leave the gate on screen after a successful unlock.
  const submitStart = appJs.indexOf('dedicationPasswordForm?.addEventListener("submit"');
  const submitEnd = appJs.indexOf("dedicationModalBackdrop.addEventListener(\"keydown\"", submitStart);
  assert.ok(submitStart !== -1 && submitEnd > submitStart);
  const submit = appJs.slice(submitStart, submitEnd);
  assert.match(submit, /showDedicationLetter\(\)/);
  assert.match(submit, /renderFamilyLetter\(/);
  assert.doesNotMatch(submit, /\.innerHTML/);
});

test("empty passwords are rejected before any decryption attempt", () => {
  const appJs = read("app.js");
  const submitStart = appJs.indexOf('dedicationPasswordForm?.addEventListener("submit"');
  const submitEnd = appJs.indexOf("dedicationModalBackdrop.addEventListener(\"keydown\"", submitStart);
  const submit = appJs.slice(submitStart, submitEnd);

  assert.match(submit, /dedicationPassword\.value\.trim\(\)/);
  assert.match(submit, /اكتب كلمة السر الأول/);
  assert.ok(
    submit.indexOf("اكتب كلمة السر الأول") < submit.indexOf("fetchAndDecrypt"),
    "the empty-password guard must run before any decryption work"
  );
});

test("a 200 response with no renderable letter is reported instead of shown blank", () => {
  const appJs = read("app.js");
  const renderStart = appJs.indexOf("function renderFamilyLetter(letter)");
  const renderEnd = appJs.indexOf("function clearFamilyLetter()", renderStart);
  const renderer = appJs.slice(renderStart, renderEnd);

  assert.match(renderer, /return renderedSections/);
  assert.match(renderer, /section\.querySelector\("p"\)/);
  assert.match(appJs, /renderedSections === 0/);
  assert.match(appJs, /محتواها مش مكتمل/);
});

test("the family letter is decrypted on the device, not fetched from an API", () => {
  const appJs = read("app.js");
  const lock = read("dedication-lock.js");
  const payload = read("dedication-letter.enc.json");

  assert.doesNotMatch(appJs, /\/api\/family-letter/);
  assert.match(appJs, /TMDDedicationLock/);
  assert.match(appJs, /DEDICATION_PAYLOAD_URL/);
  assert.match(lock, /AES-256-GCM/);
  assert.match(lock, /PBKDF2/);
  assert.match(lock, /deriveKey/);
  assert.match(lock, /additionalData/);
  assert.match(payload, /"v":1/);
  assert.match(payload, /"alg":"AES-256-GCM"/);
  assert.doesNotMatch(payload, /[\u0600-\u06FF]/u);
  assert.deepEqual(Object.keys(JSON.parse(payload)).sort(), ["alg", "data", "iterations", "iv", "kdf", "salt", "v"]);
});

test("the gate keeps a local cooldown after repeated wrong codes", () => {
  const appJs = read("app.js");
  assert.match(appJs, /DEDICATION_MAX_FAILURES = 5/);
  assert.match(appJs, /DEDICATION_LOCK_MS = 60 \* 1000/);
  assert.match(appJs, /function registerDedicationFailure\(\)/);
  assert.match(appJs, /localStorage|safeSetItem/);
});
