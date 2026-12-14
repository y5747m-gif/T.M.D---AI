"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("idle shutter applies a ten second default and stays configurable from settings", () => {
  const html = read("index.html");
  const js = read("idle-shutter.js");
  assert.match(html, /id="idleShutterTimeout"/);
  assert.match(html, /option value="10000">بعد 10 ثوانٍ/);
  assert.match(html, /option value="0">إيقاف/);
  assert.match(html, /href="\/idle-shutter\.css"/);
  assert.match(html, /src="\/idle-shutter\.js"/);
  assert.match(js, /const DEFAULT_TIMEOUT = 10000/);
  assert.match(js, /ALLOWED_TIMEOUTS = \[0, 10000, 30000, 60000, 300000, 600000\]/);
  assert.match(js, /localStorage\.setItem\(STORAGE_KEY, String\(timeout\)\)/);
  assert.match(js, /localStorage\.getItem\(STORAGE_KEY\)/);
  // A missing key must not be read as Number(null) === 0 ("off").
  assert.match(js, /stored !== null && stored !== ""/);
  assert.match(html, /10 ثوانٍ، ويمكن تغييرها/);
});

test("idle shutter closes on inactivity and follows the finger up and down", () => {
  const js = read("idle-shutter.js");
  assert.match(js, /setTimeout\(\(\) => \{[\s\S]*?closeShutter\(\)/);
  assert.match(js, /function closeShutter\(\)/);
  assert.match(js, /function openShutter\(\)/);
  // Live drag tracking in both directions.
  assert.match(js, /applyCovered\(drag\.startCovered \+ dy \/ drag\.height\)/);
  assert.match(js, /function settleFromDrag\(velocity\)/);
  assert.match(js, /let state = "open"; \/\/ open \| closing \| closed \| dragging \| opening/);
  assert.match(js, /aria-label="اسحب لأعلى لفتح الشاشة والعودة إلى آسو"/);
});

test("idle shutter is solid brushed metal, never translucent", () => {
  const css = read("idle-shutter.css");
  assert.match(css, /idle-shutter__curtain/);
  assert.match(css, /idle-shutter__door/);
  assert.match(css, /idle-shutter__housing-cap/);
  assert.match(css, /idle-shutter__rail/);
  assert.match(css, /idle-shutter__bottom-bar/);
  // Solid metal slats, no backdrop blur / translucent glass effect.
  assert.match(css, /repeating-linear-gradient\(180deg,[\s\S]*?#454b50[\s\S]*?#111314 34px\)/);
  assert.doesNotMatch(css, /backdrop-filter/);
  assert.doesNotMatch(css, /rgba\(14, 15, 15, \.58\)/);
  assert.match(css, /\.idle-shutter\.is-animating \.idle-shutter__door[\s\S]*?transition: transform/);
  assert.match(css, /idle-shutter-roll/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
