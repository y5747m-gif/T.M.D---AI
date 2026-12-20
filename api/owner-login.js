"use strict";

const { safeEqual, createOwnerToken } = require("./_auth");
const { applyCors } = require("./_cors");
const { enforceRateLimit, resetRateLimits } = require("./_ratelimit");

/*
 * حد محاولات تسجيل الدخول لكل IP:
 * 10 محاولات لكل 15 دقيقة (تشمل الناجحة والفاشلة) — حماية من التخمين.
 */
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

module.exports = async function ownerLoginHandler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (applyCors(req, res, { methods: "POST, OPTIONS", headers: "Content-Type" })) return;

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "استخدم POST." });
  }

  const attempts = enforceRateLimit(req, {
    name: "owner-login",
    limit: LOGIN_MAX_ATTEMPTS,
    windowMs: LOGIN_WINDOW_MS
  });

  if (!attempts.ok) {
    res.setHeader("Retry-After", String(attempts.retryAfterSeconds));
    return res.status(429).json({
      ok: false,
      error:
        "محاولات دخول كثيرة من هذا الجهاز. انتظر " +
        Math.ceil(attempts.retryAfterSeconds / 60) +
        " دقيقة ثم حاول مجددًا."
    });
  }

  const ownerPassword = String(process.env.OWNER_PASSWORD || "");
  const ownerSecret = String(process.env.OWNER_SECRET || "");
  if (!ownerPassword || !ownerSecret) {
    return res.status(503).json({
      ok: false,
      error: "إعدادات دخول المالك غير مكتملة على الخادم."
    });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body || "{}"); } catch { body = null; }
  }
  const password = typeof body?.password === "string" ? body.password : "";
  if (!password || password.length > 256 || !safeEqual(password, ownerPassword)) {
    return res.status(401).json({ ok: false, error: "بيانات الدخول غير صحيحة." });
  }

  // Signed short-lived bearer credential; OWNER_SECRET itself never leaves the server.
  return res.status(200).json({ ok: true, token: createOwnerToken(ownerSecret) });
};

module.exports._test = {
  resetRateLimit() {
    resetRateLimits();
  }
};
