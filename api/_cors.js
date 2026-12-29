"use strict";

/*
 * ============================================================
 * ASO (آسو الأذرع الأخطبوطية) — CORS helper (same-origin + explicit allowlist).
 *
 * لا نعيد `Access-Control-Allow-Origin: *` أبدًا: واجهات API هذه
 * محمية بمفاتيح الخادم ولا يجب أن تستهلكها مواقع خارجية.
 *
 * يُسمح فقط بـ:
 *  1) نفس النطاق (Origin يطابق Host الطلب) — الحالة الطبيعية للموقع.
 *  2) نطاقات صريحة في متغير البيئة ALLOWED_ORIGINS (مفصولة بفواصل).
 *
 * الطلبات من نفس النطاق لا تحتاج رؤوس CORS أصلًا (المتصفح لا يفرضها)،
 * لذلك نضيف الرؤوس فقط عند التطابق ونخزن `Vary: Origin`.
 * ============================================================
 */

function parseAllowedOrigins() {
  return String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((entry) => entry.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function isOriginAllowed(req) {
  const origin = String(req?.headers?.origin || "").replace(/\/+$/, "");
  if (!origin) return false;

  const allowed = parseAllowedOrigins();
  if (allowed.includes(origin)) return true;

  // Same-origin: Origin host must match the Host header of the request.
  const host = String(req?.headers?.host || "").toLowerCase();
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

/**
 * Apply CORS headers for an allowed origin and answer OPTIONS preflights.
 * @returns {boolean} true when the request was an OPTIONS preflight and has been answered.
 */
function applyCors(req, res, { methods = "POST, OPTIONS", headers = "Content-Type, Authorization" } = {}) {
  res.setHeader("Vary", "Origin");

  if (isOriginAllowed(req)) {
    res.setHeader("Access-Control-Allow-Origin", String(req.headers.origin));
    res.setHeader("Access-Control-Allow-Methods", methods);
    res.setHeader("Access-Control-Allow-Headers", headers);
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }

  return false;
}

module.exports = {
  parseAllowedOrigins,
  isOriginAllowed,
  applyCors
};
