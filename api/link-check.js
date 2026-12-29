"use strict";

/* =========================================================
   ASO (آسو الأذرع الأخطبوطية) — /api/link-check
   فحص حيّ للرابط: هل يفتح فعلاً؟
   حماية SSRF: يمنع الروابط الداخلية (localhost / شبكات خاصة /
   عناوين IP داخلية) ولا يُرسل إلا لخوادم عامة على http/https.
   ========================================================= */

const dns = require("node:dns").promises;
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");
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
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;              // 198.18/15
  if (a >= 224) return true;                                         // multicast + reserved
  return false;
}

function isPrivateIPv6(ip) {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "::1" || normalized === "::") return true;
  // Only globally routable unicast IPv6 (2000::/3) is eligible.
  if (!/^[23][0-9a-f]{0,3}:/.test(normalized)) return true;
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
  if (parsed.username || parsed.password) return { ok: false, error: "بيانات الدخول داخل الرابط غير مسموحة." };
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
function decodeMetadata(value) {
  return String(value || "").replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|quot|lt|gt|#39|#x27);/gi, entity => ({"&amp;":"&", "&quot;":'"', "&lt;":"<", "&gt;":">", "&#39;":"'", "&#x27;":"'"})[entity.toLowerCase()] || "")
    .replace(/\s+/g, " ").trim();
}

function extractMetadata(html, pageUrl) {
  const tags = {};
  for (const match of html.matchAll(/<meta\s+[^>]*>/gi)) {
    const attrs = {};
    for (const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4];
    }
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (key && attrs.content && !tags[key]) tags[key] = decodeMetadata(attrs.content);
  }
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metadata = {
    title: (tags["og:title"] || tags["twitter:title"] || decodeMetadata(titleTag && titleTag[1])).slice(0, 180),
    description: (tags["og:description"] || tags["twitter:description"] || tags.description || "").slice(0, 300)
  };
  try {
    const image = new URL(tags["og:image"] || tags["twitter:image"] || "", pageUrl);
    const page = new URL(pageUrl);
    // Do not let a page cause the browser to request an unrelated or local host.
    if ((tags["og:image"] || tags["twitter:image"]) && image.protocol === "https:" && image.hostname === page.hostname && !image.username && !image.password && !image.port) metadata.image = image.href;
  } catch { /* preview without image */ }
  return metadata;
}

/* Pin DNS for the actual connection. Redirects are not followed: each new
   destination would otherwise need the same validation and DNS pinning. */
async function probeUrl(parsedUrl) {
  const host = parsedUrl.hostname.replace(/^\[|\]$/g, "");
  let addresses;
  try {
    addresses = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true });
  } catch { return { alive: false, status: 0, error: "تعذر حل اسم النطاق." }; }
  if (!addresses.length || addresses.some(entry => isPrivateAddress(entry.address))) {
    return { alive: false, status: 0, error: "النطاق يشير إلى عنوان داخلي." };
  }
  return new Promise(resolve => {
    const client = parsedUrl.protocol === "https:" ? https : http;
    let done = false;
    let timer;
    const finish = result => { if (!done) { done = true; clearTimeout(timer); resolve(result); } };
    const request = client.get(parsedUrl, {
      lookup: (_hostname, _options, callback) => callback(null, addresses[0].address, addresses[0].family),
      headers: { "User-Agent": "Aso-LinkCheck/1.0", "Accept": "text/html,application/xhtml+xml" },
      timeout: CHECK_TIMEOUT_MS
    }, response => {
      const status = response.statusCode || 0;
      const contentType = (response.headers["content-type"] || "").split(";")[0].trim();
      const result = { alive: status >= 200 && status < 400, status, contentType };
      if (status < 200 || status >= 300 || !/^(text\/html|application\/xhtml\+xml)$/i.test(contentType)) {
        response.destroy(); finish(result); return;
      }
      let size = 0;
      const chunks = [];
      response.on("data", chunk => {
        const remaining = 262144 - size;
        if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
        size += chunk.length;
        if (size >= 262144) { response.destroy(); finish({ ...result, preview: extractMetadata(Buffer.concat(chunks).toString("utf8"), parsedUrl.href) }); }
      });
      response.on("end", () => finish({ ...result, preview: extractMetadata(Buffer.concat(chunks).toString("utf8"), parsedUrl.href) }));
      response.on("error", () => finish(result));
    });
    timer = setTimeout(() => request.destroy(), CHECK_TIMEOUT_MS);
    request.on("timeout", () => request.destroy());
    request.on("error", () => finish({ alive: false, status: 0, error: "تعذر الاتصال بالرابط." }));
  });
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

  const rate = enforceRateLimit(req, { name: "link-check", limit: Math.max(1, Number(process.env.LINKCHECK_MAX_REQUESTS_PER_HOUR) || 10000), windowMs: 60 * 60 * 1000 });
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
      preview: result.preview,
      error: result.error
    });
  } catch (error) {
    console.error("ASO /api/link-check error", error);
    return sendJSON(res, 500, { ok: false, code: "SERVER_ERROR", error: "حدث خطأ أثناء فحص الرابط." });
  }
};

/* اختبارات داخلية */
module.exports._test = {
  parseSafeUrl,
  isPrivateIPv4,
  isPrivateIPv6,
  isPrivateAddress,
  assertPublicHost,
  extractMetadata
};
