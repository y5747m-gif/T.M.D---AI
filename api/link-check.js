"use strict";

/* =========================================================
   Aso AI (آسو إي آي) — /api/link-check
   فحص حيّ للرابط: هل يفتح فعلاً؟
   حماية SSRF: يمنع الروابط الداخلية (localhost / شبكات خاصة /
   عناوين IP داخلية) ولا يُرسل إلا لخوادم عامة على http/https.
   ========================================================= */

const dns = require("node:dns").promises;
const net = require("node:net");
const { applyCors } = require("./_cors");
const { enforceRateLimit } = require("./_ratelimit");

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);
const CHECK_TIMEOUT_MS = 7000;
const MAX_URL_LENGTH = 2000;

function sendJSON(res, status, body) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
}

/* ---------- حظر الشبكات الداخلية (SSRF guard) ---------- */
function isPrivateIPv4(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true; // غير قابل للقراءة → ارفض
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;                 // 0.0.0.0/8, 10/8, 127/8
  if (a === 169 && b === 254) return true;                           // 169.254/16 (metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;                  // 172.16/12
  if (a === 192 && b === 168) return true;                           // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true;                 // 100.64/10 (CGNAT)
  if (a === 192 && b === 0) return true;                             // 192.0.0/24 + 192.0.2/24
  if (a === 198 && (b === 18 || b === 19)) return true;              // 198.18/15
  if (a >= 224) return true;                                         // multicast + reserved
  return false;
}

function isPrivateIPv6(ip) {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;  // fc00::/7
  if (normalized.startsWith("fe8") || normalized.startsWith("fe9") ||
      normalized.startsWith("fea") || normalized.startsWith("feb")) return true; // fe80::/10
  if (normalized.startsWith("::ffff:")) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) return isPrivateIPv4(v4);
    return true;
  }
  return false;
}

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

/* ---------- تحليل الرابط قبل الفحص ---------- */
function parseSafeUrl(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > MAX_URL_LENGTH) {
    return { ok: false, error: "الرابط مفقود أو طويل بشكل غير مقبول." };
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: "صيغة الرابط غير صحيحة." };
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, error: "لا يُقبل إلا روابط http وhttps." };
  }
  if (!ALLOWED_PORTS.has(parsed.port)) {
    return { ok: false, error: "المنفذ المستخدم غير مسموح للفحص." };
  }
  return { ok: true, url: parsed };
}

/* ---------- التحقق من أن المضيف ليس داخليًا ---------- */
async function assertPublicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();

  // أسماء داخلية مباشرة
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal") || host === "0.0.0.0") {
    return { ok: false, error: "الروابط إلى الشبكات الداخلية غير مسموح فحصها." };
  }

  // إن كان العنوان IP مباشرة فتحقق منه دون DNS
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) {
      return { ok: false, error: "الروابط إلى عناوين IP الداخلية غير مسموح فحصها." };
    }
    return { ok: true };
  }

  // حل الاسم عبر DNS ثم فحص كل العناوين
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    return { ok: false, error: "تعذر حل اسم النطاق." };
  }
  if (!addresses.length) {
    return { ok: false, error: "لم يُعثر على عناوين للنطاق." };
  }
  for (const entry of addresses) {
    if (isPrivateAddress(entry.address)) {
      return { ok: false, error: "النطاق يشير إلى عنوان داخلي — الفحص مرفوض." };
    }
  }
  return { ok: true };
}

/* ---------- الفحص الحيّ ---------- */
async function probeUrl(parsedUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  const headers = {
    "User-Agent": "Aso-LinkCheck/1.0 (+https://t-m-d-ai.vercel.app)",
    "Accept": "text/html,application/xhtml+xml,*/*;q=0.8"
  };

  try {
    let response = await fetch(parsedUrl.href, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers
    });

    // بعض الخوادم ترفض HEAD — جرّب GET محدودًا
    if (response.status === 405 || response.status === 501 || response.status === 403) {
      response = await fetch(parsedUrl.href, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: { ...headers, Range: "bytes=0-0" }
      });
    }

    return {
      alive: response.ok || (response.status >= 300 && response.status < 400),
      status: response.status,
      contentType: (response.headers.get("content-type") || "").split(";")[0].trim() || undefined
    };
  } catch (error) {
    const aborted = error && (error.name === "AbortError" || String(error.message).includes("abort"));
    return {
      alive: false,
      status: 0,
      error: aborted ? "انتهت مهلة الفحص." : "تعذر الاتصال بالرابط."
    };
  } finally {
    clearTimeout(timer);
  }
}

/* =========================================================
   MAIN HANDLER — GET /api/link-check?url=...
   ========================================================= */
module.exports = async function handler(req, res) {
  if (applyCors(req, res, { methods: "GET, OPTIONS", headers: "Content-Type" })) {
    return;
  }

  if (req.method !== "GET") {
    return sendJSON(res, 405, { ok: false, code: "METHOD_NOT_ALLOWED", error: "Method Not Allowed" });
  }

  const rate = enforceRateLimit(req, { name: "link-check", limit: 40, windowMs: 60 * 60 * 1000 });
  if (!rate.ok) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    return sendJSON(res, 429, {
      ok: false,
      code: "RATE_LIMITED",
      error: "تم تجاوز حد فحص الروابط. حاول بعد " + rate.retryAfterSeconds + " ثانية."
    });
  }

  try {
    const source = req.query && typeof req.query.url === "string"
      ? req.query.url
      : "";
    const parsed = parseSafeUrl(source);
    if (!parsed.ok) {
      return sendJSON(res, 400, { ok: false, code: "INVALID_URL", error: parsed.error });
    }

    const hostCheck = await assertPublicHost(parsed.url.hostname);
    if (!hostCheck.ok) {
      return sendJSON(res, 400, { ok: false, code: "BLOCKED_HOST", error: hostCheck.error });
    }

    const result = await probeUrl(parsed.url);
    return sendJSON(res, 200, {
      ok: true,
      alive: result.alive,
      status: result.status,
      contentType: result.contentType,
      error: result.error
    });
  } catch (error) {
    console.error("Aso AI /api/link-check error", error);
    return sendJSON(res, 500, { ok: false, code: "SERVER_ERROR", error: "حدث خطأ أثناء فحص الرابط." });
  }
};

/* اختبارات داخلية */
module.exports._test = {
  parseSafeUrl,
  isPrivateIPv4,
  isPrivateIPv6,
  isPrivateAddress,
  assertPublicHost
};
