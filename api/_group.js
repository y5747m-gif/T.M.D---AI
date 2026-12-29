"use strict";

/*
 * =========================================================
 * ASO (آسو الأذرع الأخطبوطية) — بوابة Group API الموحّدة
 * Vercel Serverless Helper
 * =========================================================
 *
 * بوابة واحدة متوافقة مع OpenAI (نقطة نهاية chat completions)
 * تُفتح بمفتاح واحد أو أكثر من مفاتيح Group API.
 *
 * متغيرات بيئة الخادم فقط (لا تصل أي قيمة إلى المتصفح أبدًا):
 *   GROUP_API_KEY          المفتاح الأساسي
 *   GROUP_API_KEY2         مفتاح إضافي (تدوير الحصة + انتقال تلقائي عند الفشل)
 *   GROUP_API_KEY3         ... إلخ (أي مفاتيح مرقّمة لاحقة)
 *   GROUP_API_BASE_URL     رابط البوابة من لوحة Group API (غالبًا ينتهي بـ /v1)
 *   GROUP_API_MODEL        معرّف نموذج الدردشة داخل البوابة
 *   GROUP_API_IMAGE_MODEL  معرّف نموذج تحليل الصور (اختياري،
 *                          وبدونه يُستخدم GROUP_API_MODEL)
 *
 * البوابة لا تُفعَّل إلا عند اكتمال (مفتاح + رابط + نموذج).
 * بدونها يبقى سلوك الموقع كما هو تمامًا: Groq أولًا ثم MiniMax.
 */

const NUMBERED_KEY_PATTERN = /^GROUP_API_KEY(\d+)$/;
let rotationCursor = 0;

function collectGroupApiKeys(primaryKey, env = process.env) {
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

function getGroupApiKeys(env = process.env) {
  return collectGroupApiKeys(env.GROUP_API_KEY, env);
}

/*
 * إعادة ترتيب المفاتيح مع كل طلب حتى تُستثمر حصة كل مفتاح بالتساوي.
 */
function getRotatedGroupApiKeys(primaryKey = process.env.GROUP_API_KEY) {
  const keys = collectGroupApiKeys(primaryKey);
  if (keys.length <= 1) return keys;

  const start = rotationCursor % keys.length;
  rotationCursor = (start + 1) % keys.length;

  return [...keys.slice(start), ...keys.slice(0, start)];
}

function resetGroupKeyRotation() {
  rotationCursor = 0;
}

/*
 * رابط البوابة: يُقبل كما هو من اللوحة، ويُطهَّر من شرطة مائلة أخيرة
 * أو من نهاية مسار كامل (/chat/completions) إن لُصق بالخطأ.
 * يُرجع null عند غيابه أو عدم صلاحيته حتى لا تُفعَّل البوابة جزئيًا.
 */
function getGroupBaseUrl(env = process.env) {
  let raw = String(env.GROUP_API_BASE_URL || "").trim();
  if (!raw) return null;

  raw = raw.replace(/\/+$/, "");
  raw = raw.replace(/\/(chat\/completions|images\/generations)$/, "");

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (!/^https?:$/.test(parsed.protocol)) return null;
  return raw;
}

function getGroupChatModel(env = process.env) {
  const model = String(env.GROUP_API_MODEL || "").trim();
  return model || null;
}

function getGroupVisionModel(env = process.env) {
  const model = String(
    env.GROUP_API_IMAGE_MODEL || env.GROUP_API_MODEL || ""
  ).trim();
  return model || null;
}

function isGroupChatConfigured(env = process.env) {
  return Boolean(
    getGroupApiKeys(env).length &&
    getGroupBaseUrl(env) &&
    getGroupChatModel(env)
  );
}

function isGroupVisionConfigured(env = process.env) {
  return Boolean(
    getGroupApiKeys(env).length &&
    getGroupBaseUrl(env) &&
    getGroupVisionModel(env)
  );
}

/*
 * هل يستفيد الطلب من إعادة إرساله بمفتاح Group آخر؟
 * أخطاء المفتاح/الحصة/الصلاحيات أو أعطال البوابة نعم؛
 * أخطاء الطلب نفسها (400) لا تُصلح بتبديل المفتاح.
 */
function canRetryGroupWithAnotherKey(response, data) {
  if (!response) return true;
  if (response.ok) return Boolean(data && data.error);
  return (
    [401, 402, 403, 404, 408, 429].includes(response.status) ||
    response.status >= 500
  );
}

module.exports = {
  collectGroupApiKeys,
  getGroupApiKeys,
  getRotatedGroupApiKeys,
  resetGroupKeyRotation,
  getGroupBaseUrl,
  getGroupChatModel,
  getGroupVisionModel,
  isGroupChatConfigured,
  isGroupVisionConfigured,
  canRetryGroupWithAnotherKey
};
