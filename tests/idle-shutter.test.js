"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("idle shutter is configurable from the app settings and defaults to ten seconds", () => {
  const html = read("index.html");
  const js = read("idle-shutter.js");
  assert.match(html, /id="idleShutterTimeout"/);
  assert.match(html, /option value="10000">بعد 10 ثوانٍ/);
  assert.match(html, /option value="0">إيقاف/);
  assert.match(html, /href="\/idle-shutter\.css"/);
  assert.match(html, /src="\/idle-shutter\.js"/);
  assert.match(js, /const DEFAULT_TIMEOUT = 10000/);
  assert.match(js, /localStorage\.setItem\(STORAGE_KEY, String\(timeout\)\)/);
  assert.match(js, /localStorage\.getItem\(STORAGE_KEY\)/);
});

test("idle shutter closes on inactivity and opens on an upward swipe", () => {
  const js = read("idle-shutter.js");
  assert.match(js, /setTimeout\(\(\) => \{[\s\S]*?closeShutter\(\)/);
  assert.match(js, /pointerStartY - event\.clientY >= 48/);
  assert.match(js, /pointerStartY - event\.clientY >= 36/);
  assert.match(js, /function openShutter\(\)/);
  assert.match(js, /aria-label="اسحب لأعلى لفتح الشاشة والعودة إلى آسو"/);
});

test("shutter slats are translucent and animate progressively in both directions", () => {
  const css = read("idle-shutter.css");
  const js = read("idle-shutter.js");
  assert.match(css, /rgba\(14, 15, 15, \.58\)/);
  assert.match(css, /backdrop-filter: blur\(1\.2px\)/);
  assert.match(css, /idle-shutter__housing-cap/);
  assert.match(css, /idle-shutter__rail/);
  assert.match(css, /idle-shutter__bottom-bar/);
  assert.match(css, /\.idle-shutter\.is-closing[\s\S]*?transform: translate3d\(0, 0, 0\)/);
  assert.match(css, /\.idle-shutter\.is-opening[\s\S]*?transform: translate3d\(0, -110%, 0\)/);
  assert.match(js, /i \* STAGGER_MS/);
  assert.match(js, /SLAT_COUNT - 1 - index/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
