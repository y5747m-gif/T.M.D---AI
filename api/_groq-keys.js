"use strict";

/*
 * =========================================================
 * ASO (آسو الأذرع الأخطبوطية) — مفاتيح Groq المتعددة
 * Vercel Serverless Helper
 * =========================================================
 *
 * يُقرأ من متغيرات بيئة الخادم فقط، ولا يُرسل أي مفتاح إلى المتصفح:
 *   GROQ_API_KEY   المفتاح الأساسي
 *   GROQ_API_KEY2  مفتاح إضافي (لزيادة الحصة وتجاوز حدود المفتاح الواحد)
 *   GROQ_API_KEY3  ... إلخ (يدعم أي مفاتيح مرقّمة لاحقة)
 *
 * تُوزَّع الطلبات بالتدوير بين المفاتيح المتاحة، وعند فشل مفتاح
 * (429 / 401 / 403 / خطأ شبكة ...) ينتقل الخادم للمفتاح التالي تلقائيًا.
 */

const NUMBERED_KEY_PATTERN = /^GROQ_API_KEY(\d+)$/;
let rotationCursor = 0;

function collectGroqApiKeys(primaryKey, env = process.env) {
  const primary = String(primaryKey || "").trim();

  const numbered = Object.keys(env)
    .map((name) => {
      const match = NUMBERED_KEY_PATTERN.exec(name);
      return match ? { index: Number(match[1]), name } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.index - b.index)
    .map(({ name }) => String(env[name] || "").trim())
    .filter(Boolean);

  return [...new Set([primary, ...numbered].filter(Boolean))];
}

function getGroqApiKeys(env = process.env) {
  return collectGroqApiKeys(env.GROQ_API_KEY, env);
}

/*
 * إعادة ترتيب المفاتيح مع كل طلب حتى تُستثمر حصة كل مفتاح
 * بالتساوي بدل استنفاد المفتاح الأساسي وحده.
 */
function getRotatedGroqApiKeys(primaryKey = process.env.GROQ_API_KEY) {
  const keys = collectGroqApiKeys(primaryKey);
  if (keys.length <= 1) return keys;

  const start = rotationCursor % keys.length;
  rotationCursor = (start + 1) % keys.length;

  return [...keys.slice(start), ...keys.slice(0, start)];
}

function resetGroqKeyRotation() {
  rotationCursor = 0;
}

/*
 * هل يستفيد الطلب من إعادة إرساله بمفتاح Groq آخر؟
 * أخطاء المفتاح/الحصة/الصلاحيات أو أعطال الخادم نعم؛
 * أخطاء الطلب نفسها (400 / 413) لا تُصلح بتبديل المفتاح.
 */
function canRetryGroqWithAnotherKey(response, data) {
  if (!response) return true; // انقطاع شبكة أو مهلة
  if (response.ok) return Boolean(data && data.error);
  return (
    [401, 402, 403, 404, 408, 429].includes(response.status) ||
    response.status >= 500
  );
}

module.exports = {
  getGroqApiKeys,
  getRotatedGroqApiKeys,
  resetGroqKeyRotation,
  canRetryGroqWithAnotherKey
};
