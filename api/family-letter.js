"use strict";

const crypto = require("crypto");
const attemptsByIp = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const MAX_CONTENT_BYTES = 32 * 1024;

function send(res, status, body) {
  return res.status(status).json(body);
}

function getClientKey(req) {
  const forwarded = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const address = String(req.headers?.["x-real-ip"] || forwarded || "unknown").slice(0, 80);
  return crypto.createHash("sha256").update(address).digest("hex");
}

function getRequestBody(req) {
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body || "{}"); } catch { return null; }
  }
  return req.body && typeof req.body === "object" ? req.body : null;
}

function isValidLetter(letter) {
  if (!letter || typeof letter !== "object" || Array.isArray(letter)) return false;
  if (typeof letter.title !== "string" || letter.title.length > 120) return false;
  if (!Array.isArray(letter.members) || letter.members.length < 1 || letter.members.length > 8) return false;
  return letter.members.every((member) =>
    member && typeof member.name === "string" && member.name.length > 0 && member.name.length <= 80 &&
    Array.isArray(member.paragraphs) && member.paragraphs.length >= 1 && member.paragraphs.length <= 6 &&
    member.paragraphs.every((paragraph) => typeof paragraph === "string" && paragraph.length > 0 && paragraph.length <= 1800)
  );
}

module.exports = async function familyLetterHandler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Vary", "Origin");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { ok: false, error: "استخدم POST لفتح الرسالة." });
  }
  const declaredLength = Number(req.headers?.["content-length"] || 0);
  if (declaredLength > 2048) return send(res, 413, { ok: false, error: "حجم الطلب أكبر من المسموح." });

  const origin = req.headers?.origin;
  const host = req.headers?.host;
  if (origin && host) {
    try {
      if (new URL(origin).host.toLowerCase() !== String(host).toLowerCase()) return send(res, 403, { ok: false, error: "الطلب غير مسموح." });
    } catch {
      return send(res, 403, { ok: false, error: "الطلب غير مسموح." });
    }
  }

  const expectedPassword = String(process.env.FAMILY_LETTER_PASSWORD || "").trim();
  const content = String(process.env.FAMILY_LETTER_CONTENT || "");
  if (!expectedPassword || !content) {
    return send(res, 503, { ok: false, error: "الرسالة العائلية لسه محتاجة إعداد آمن على الخادم." });
  }
  if (Buffer.byteLength(content, "utf8") > MAX_CONTENT_BYTES) {
    return send(res, 503, { ok: false, error: "إعداد الرسالة أكبر من الحد المسموح." });
  }

  const body = getRequestBody(req);
  const suppliedPassword = typeof body?.password === "string" ? body.password.trim() : "";
  if (!body || suppliedPassword.length > 128) {
    return send(res, 400, { ok: false, error: "الطلب غير صالح." });
  }

  const key = getClientKey(req);
  const now = Date.now();
  let attempt = attemptsByIp.get(key);
  if (!attempt || now - attempt.startedAt >= WINDOW_MS) {
    if (attemptsByIp.size >= 5000) {
      for (const [addressHash, state] of attemptsByIp) {
        if (now - state.startedAt >= WINDOW_MS) attemptsByIp.delete(addressHash);
      }
      if (attemptsByIp.size >= 5000) {
        return send(res, 429, { ok: false, error: "مش قادرين نستقبل محاولات جديدة دلوقتي. جرّب بعد شوية." });
      }
    }
    attempt = { startedAt: now, failures: 0 };
    attemptsByIp.set(key, attempt);
  }
  if (attempt.failures >= MAX_FAILED_ATTEMPTS) {
    res.setHeader("Retry-After", String(Math.ceil((WINDOW_MS - (now - attempt.startedAt)) / 1000)));
    return send(res, 429, { ok: false, error: "محاولات كتير في وقت قصير. استنى شوية وجرّب تاني." });
  }

  const candidateDigest = crypto.createHash("sha256").update(suppliedPassword.toLowerCase(), "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expectedPassword.toLowerCase(), "utf8").digest();
  if (!crypto.timingSafeEqual(candidateDigest, expectedDigest)) {
    attempt.failures += 1;
    return send(res, 401, { ok: false, error: "كلمة السر مش مظبوطة، جرّب تاني." });
  }

  attemptsByIp.delete(key);
  let familyLetter;
  try {
    // The explicit prefix keeps environment-management integrations from
    // coercing a JSON string into an object before saving the secret value.
    // Raw JSON remains supported for existing deployments.
    familyLetter = JSON.parse(content.startsWith("json:") ? content.slice(5) : content);
  } catch {
    return send(res, 503, { ok: false, error: "إعداد الرسالة مش سليم على الخادم." });
  }
  if (!isValidLetter(familyLetter)) {
    return send(res, 503, { ok: false, error: "تنسيق الرسالة مش سليم على الخادم." });
  }

  return send(res, 200, { ok: true, familyLetter });
};

module.exports._test = {
  resetRateLimit() { attemptsByIp.clear(); },
  isValidLetter,
  attemptsByIp
};
