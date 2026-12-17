"use strict";

/* ===========================================================================
   Aso AI (آسو إي آي) — CSS bundle freshness test
   يتحقق من أن bundle-modals.css محدَّث دائمًا مقارنة بمصادره الأربعة
   (seedance-studio / eraser-studio / dedication / experience-2027)،
   حتى لا يُنسى إعادة البناء بعد أي تعديل على ملفات الأنماط.
   =========================================================================== */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const { SOURCES, OUTPUT, buildBundle } = require("../scripts/build-css.js");

test("bundle-modals.css is up to date with its sources (run npm run build:css)", () => {
  const outPath = path.join(ROOT, OUTPUT);
  assert.ok(fs.existsSync(outPath), `${OUTPUT} must exist`);

  for (const source of SOURCES) {
    assert.ok(fs.existsSync(path.join(ROOT, source)), `${source} must exist`);
  }

  const actual = fs.readFileSync(outPath, "utf8").trim();
  const expected = buildBundle().trim();
  assert.equal(
    actual,
    expected,
    `${OUTPUT} is stale — run: npm run build:css`
  );
});

test("index.html loads the bundle and the sources stay on disk for theming/tests", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(indexHtml, /<link rel="stylesheet" href="\/bundle-modals\.css"/);
  // الملفات المصدرية تبقى في المستودع (تقرأها الاختبارات والصيانة)
  for (const source of SOURCES) {
    assert.ok(fs.existsSync(path.join(ROOT, source)), `${source} must exist`);
  }
});
