"use strict";

const { safeEqual, createOwnerToken } = require("./_auth");

module.exports = async function ownerLoginHandler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "استخدم POST." });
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
