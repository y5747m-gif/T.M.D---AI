"use strict";

/*
 * ============================================================
 * ASO (آسو الأذرع الأخطبوطية) — Shared in-memory sliding-window limiter.
 *
 * ملاحظة مهمة: هذه الحماية ذاكرية (per serverless instance).
 * على Vercel تُعاد مع كل نسخة/تشغيل جديد، وهي طبقة أمان إضافية
 * وليست بديلاً عن تحديد المعدّل على مستوى الحافة (WAF/KV).
 * ============================================================
 */

const windows = new Map();

function clientIp(req) {
  const headers = req?.headers || {};
  const forwarded = String(headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || String(headers["x-real-ip"] || "").trim() || "unknown";
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

/**
 * Sliding-window limiter.
 * @param {object} req - request (reads x-forwarded-for / x-real-ip)
 * @param {object} options
 * @param {string} options.name - bucket namespace (e.g. "chat")
 * @param {number} options.limit - max requests per window
 * @param {number} [options.windowMs] - window size in ms (default 1 hour)
 * @param {string} [options.key] - override bucket key (default: client IP)
 * @returns {{ok: boolean, retryAfterSeconds: number, remaining: number}}
 */
function enforceRateLimit(req, { name, limit, windowMs = 60 * 60 * 1000, key } = {}) {
  const max = positiveInt(limit, 1);
  const bucketKey = `${name}:${key || clientIp(req)}`;
  const now = Date.now();

  let hits = windows.get(bucketKey);
  if (!hits) {
    hits = [];
    windows.set(bucketKey, hits);
  }

  // Drop timestamps outside the window (sliding window).
  while (hits.length && now - hits[0] >= windowMs) hits.shift();

  if (hits.length >= max) {
    const retryAfterMs = windowMs - (now - hits[0]);
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      remaining: 0
    };
  }

  hits.push(now);
  return { ok: true, retryAfterSeconds: 0, remaining: max - hits.length };
}

function resetRateLimits() {
  windows.clear();
}

module.exports = {
  clientIp,
  enforceRateLimit,
  resetRateLimits
};
