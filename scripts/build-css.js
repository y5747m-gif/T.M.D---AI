#!/usr/bin/env node
"use strict";

/* =========================================================
   ASO (آسو الأذرع الأخطبوطية) — CSS bundle builder
   يدمج أنماط المودالات/الأقسام غير الحرجة في ملف واحد
   (bundle-modals.css) لتقليل عدد طلبات الشبكة عند الإقلاع.

   المصدر الحقيقي لكل نمط يبقى ملفه الأصلي — هذا الـ bundle
   مولَّد، و`tests/build-css.test.js` يتحقق أنه محدَّث دائمًا.

   التشغيل:  npm run build:css
   ========================================================= */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

/* ترتيب الدمج مهم: الأنماط اللاحقة تتفوق عند تعارض القواعد */
const SOURCES = [
  "seedance-studio.css",
  "eraser-studio.css",
  "dedication.css",
  "experience-2027.css"
];

const OUTPUT = "bundle-modals.css";

function buildBundle() {
  const parts = [
    "/* =========================================================",
    "   ASO (آسو الأذرع الأخطبوطية) — bundle-modals.css (ملف مولَّد — لا تحرّره يدويًا)",
    "   مبني من: " + SOURCES.join(" + "),
    "   أعد البناء عبر: npm run build:css",
    "   ========================================================= */",
    ""
  ];

  for (const source of SOURCES) {
    const css = fs.readFileSync(path.join(ROOT, source), "utf8").trim();
    parts.push("/* ===== BEGIN " + source + " ===== */");
    parts.push(css);
    parts.push("/* ===== END " + source + " ===== */");
    parts.push("");
  }

  return parts.join("\n");
}

if (require.main === module) {
  const out = buildBundle();
  fs.writeFileSync(path.join(ROOT, OUTPUT), out);
  console.log(`✓ ${OUTPUT} built from ${SOURCES.length} sources (${out.length} bytes)`);
}

module.exports = { SOURCES, OUTPUT, buildBundle };
