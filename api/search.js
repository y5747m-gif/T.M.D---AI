"use strict";

/* =========================================================
   ASO (آسو الأذرع الأخطبوطية) — /api/search
   بحث حيّ في الإنترنت (بدون مفاتيح API) — يُستخدم لربط
   الذكاء الاصطناعي بالإنترنت وإرجاع روابط ومصادر فعلية.
   ========================================================= */

const { applyCors } = require("./_cors");
const { enforceRateLimit } = require("./_ratelimit");
const { searchWeb } = require("./_websearch");

function sendJSON(res, status, body) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
}

module.exports = async function handler(req, res) {
  if (applyCors(req, res, { methods: "GET, OPTIONS", headers: "Content-Type" })) {
    return;
  }

  if (req.method !== "GET") {
    return sendJSON(res, 405, { ok: false, code: "METHOD_NOT_ALLOWED", error: "Method Not Allowed" });
  }

  const rate = enforceRateLimit(req, { name: "search", limit: Math.max(1, Number(process.env.SEARCH_MAX_REQUESTS_PER_HOUR) || 10000), windowMs: 60 * 60 * 1000 });
  if (!rate.ok) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    return sendJSON(res, 429, {
      ok: false,
      code: "RATE_LIMITED",
      error: "تم تجاوز حد البحث خلال الساعة. حاول بعد " + rate.retryAfterSeconds + " ثانية."
    });
  }

  try {
    const query = req.query && typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!query) {
      return sendJSON(res, 400, { ok: false, code: "EMPTY_QUERY", error: "أرسل نص البحث في المعامل q." });
    }

    const result = await searchWeb(query);
    return sendJSON(res, 200, {
      ok: result.ok,
      query: result.query,
      source: result.source,
      count: result.results.length,
      results: result.results,
      error: result.error
    });
  } catch (error) {
    console.error("ASO /api/search error", error);
    return sendJSON(res, 500, { ok: false, code: "SERVER_ERROR", error: "حدث خطأ أثناء البحث." });
  }
};
