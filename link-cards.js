"use strict";

/* ===========================================================================
   ASO (آسو الأذرع الأخطبوطية) — Link Cards (بطاقات الروابط)
   يحوّل كل رابط في ردود الذكاء الاصطناعي إلى بطاقة أنيقة مع:
   1) فحص أمان فوري للرابط (بروتوكول، نطاق، حيل تصيّد شائعة).
   2) فحص حيّ للرابط عبر /api/link-check (هل يفتح فعلاً؟).
   يعمل في كل الصفحات: window.AsoLinkCards
   =========================================================================== */

(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    module.exports._test = api._test;
  }
  if (root) {
    root.AsoLinkCards = api;
  }
})(typeof window !== "undefined" ? window : null, function () {

  /* ---------- نطاقات موثوقة معروفة (ليست ضمانًا، لكنها إشارة ثقة) ---------- */
  const TRUSTED_DOMAINS = [
    "google.com", "youtube.com", "wikipedia.org", "github.com", "apple.com",
    "microsoft.com", "openai.com", "groq.com", "minimax.io", "vercel.com",
    "stackoverflow.com", "stackexchange.com", "linkedin.com", "x.com",
    "twitter.com", "facebook.com", "instagram.com", "reddit.com", "tiktok.com",
    "amazon.com", "netflix.com", "spotify.com", "mozilla.org", "w3.org",
    "who.int", "un.org", "bbc.com", "bbc.co.uk", "aljazeera.net",
    "quran.com", "sunnah.com", "islamweb.net", "islamqa.info", "alukah.net",
    "dar-alifta.org", "mayoclinic.org", "nih.gov", "cdc.gov", "harvard.edu",
    "mit.edu", "stanford.edu", "coursera.org", "edx.org", "khanacademy.org",
    "arxiv.org", "nature.com", "sciencedirect.com", "springer.com",
    "archive.org", "medium.com", "nytimes.com", "theguardian.com",
    "cloudflare.com", "npmjs.com", "pypi.org", "python.org", "developer.mozilla.org"
  ];

  /* ---------- امتدادات/نطاقات علوية مشبوهة (تصيّد واحتيال) ---------- */
  const SUSPICIOUS_TLDS = [
    "zip", "mov", "xyz", "top", "click", "gq", "tk", "ml", "cf", "work",
    "loan", "win", "bid", "download", "racing", "review", "party", "science",
    "accountant", "date", "faith", "stream", "gdn"
  ];

  /* ---------- التحقق من صحة الرابط وتحليل أمانه ---------- */
  function analyzeUrl(rawUrl) {
    const result = {
      ok: false,
      level: "danger",           // trusted | ok | caution | danger
      domain: "",
      display: "",
      href: "",
      reasons: []
    };

    if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > 2000) {
      result.reasons.push("رابط غير صالح أو طويل بشكل مريب.");
      return result;
    }

    let parsed = null;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      result.reasons.push("تعذر قراءة الرابط (صيغة غير صحيحة).");
      return result;
    }

    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== "http:" && protocol !== "https:") {
      result.reasons.push("بروتوكول غير آمن (" + protocol + ") — تُقبل روابط http وhttps فقط.");
      return result;
    }

    if (protocol === "http:") {
      result.reasons.push("اتصال غير مشفّر (http) — الأفضل استخدام https.");
    }

    const host = parsed.hostname.toLowerCase();

    // حيل تصيّد: بيانات دخول داخل الرابط (user:pass@host)
    if (parsed.username || parsed.password) {
      result.reasons.push("الرابط يحتوي بيانات تسجيل دخول مضمّنة — حيلة تصيّد شائعة.");
    }

    // عنوان IP حرفي بدل اسم نطاق
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || host.startsWith("[") || host.endsWith("]")) {
      result.reasons.push("الرابط يستخدم عنوان IP مباشرة بدلاً من اسم نطاق — مريب.");
    }

    // نطاقات علوية مشبوهة
    const parts = host.split(".");
    const tld = parts.length > 1 ? parts[parts.length - 1] : "";
    if (SUSPICIOUS_TLDS.includes(tld)) {
      result.reasons.push("النطاق العلوي ." + tld + " يُستخدم كثيرًا في الاحتيال.");
    }

    // punycode أو محارف مختلطة (محاكاة نطاقات)
    if (host.includes("xn--") || /[^\x00-\x7F]/.test(host)) {
      result.reasons.push("اسم النطاق يحتوي محارف دولية مخفية قد تحاكي نطاقًا معروفًا.");
    }

    // منافذ غير قياسية
    if (parsed.port && !["80", "443", ""].includes(parsed.port)) {
      result.reasons.push("الرابط يستخدم منفذًا غير قياسي (" + parsed.port + ").");
    }

    // عدد مستويات نطاق كبير (تحذير خفيف)
    if (parts.length >= 5) {
      result.reasons.push("الرابط يحتوي مستويات نطاق كثيرة — تحقق من النطاق الحقيقي قبل الفتح.");
    }

    // نطاق موثوق؟
    const isTrusted = TRUSTED_DOMAINS.some(function (d) {
      return host === d || host.endsWith("." + d);
    });

    if (result.reasons.length >= 2) {
      result.level = "danger";
    } else if (isTrusted && result.reasons.length === 0) {
      result.level = "trusted";
    } else if (result.reasons.length > 0) {
      result.level = "caution";
    } else {
      result.level = "ok";
    }

    result.ok = true;
    result.domain = host.replace(/^www\./, "");
    result.display = (result.domain + (parsed.pathname !== "/" ? parsed.pathname : ""))
      .replace(/\/$/, "")
      .slice(0, 64);
    result.href = parsed.href;
    return result;
  }

  /* ---------- عناوين مستوى الأمان ---------- */
  const LEVEL_META = {
    trusted: { label: "موثوق", cls: "is-trusted", icon: "✓" },
    ok: { label: "آمن", cls: "is-ok", icon: "🔗" },
    caution: { label: "تحقّق من الرابط", cls: "is-caution", icon: "⚠" },
    danger: { label: "رابط مشبوه — لا تفتحه", cls: "is-danger", icon: "✕" }
  };

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function unescapeHtml(value) {
    return String(value)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }

  /* ---------- بناء HTML بطاقة الرابط ---------- */
  function renderLinkCard(rawUrl, label) {
    const info = analyzeUrl(unescapeHtml(rawUrl));
    const meta = LEVEL_META[info.level] || LEVEL_META.danger;
    const safeLabel = escapeHtml((label || "").trim()) || escapeHtml(info.domain || "رابط");
    const safeHref = info.ok && info.level !== "danger" ? escapeHtml(info.href) : "";
    const safeDisplay = escapeHtml(info.display || info.domain || String(rawUrl).slice(0, 64));
    const reasons = info.reasons && info.reasons.length
      ? '<div class="aso-link-card__reasons">' + info.reasons.map(function (r) {
          return "<span>• " + escapeHtml(r) + "</span>";
        }).join("") + "</div>"
      : "";

    const inner =
      '<span class="aso-link-card__glyph" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2c2.7 2.7 4 6.1 4 10s-1.3 7.3-4 10m0-20c-2.7 2.7-4 6.1-4 10s1.3 7.3 4 10M3.5 9h17m-17 6h17"/></svg>' +
      "</span>" +
      '<span class="aso-link-card__body">' +
        '<span class="aso-link-card__title">' + safeLabel + "</span>" +
        '<span class="aso-link-card__description" data-link-description hidden></span>' +
        '<span class="aso-link-card__url">' + safeDisplay + "</span>" +
        reasons +
      "</span>" +
      '<span class="aso-link-card__status ' + meta.cls + '" data-link-status>' +
        '<span class="aso-link-card__status-icon">' + meta.icon + "</span>" +
        '<span class="aso-link-card__status-label">' + meta.label + "</span>" +
      "</span>";

    const attrs =
      'class="aso-link-card ' + meta.cls + '" data-url="' + escapeHtml(info.href || String(rawUrl)) + '" data-level="' + info.level + '"';

    if (safeHref) {
      return (
        "<a " + attrs + ' href="' + safeHref + '" target="_blank" rel="noopener noreferrer nofollow">' +
        inner + "</a>"
      );
    }
    return "<div " + attrs + ' role="note" aria-label="رابط مشبوه">' + inner + "</div>";
  }

  /* ---------- حماية الكود: إخراج كتل الكود مؤقتًا قبل ربط الروابط ---------- */
  function extractCode(html) {
    const stash = [];
    let out = String(html);
    // كتل الكود متعددة الأسطر (renderMarkdown / renderRich)
    out = out.replace(/<div class="code-block-wrapper">[\s\S]*?<\/pre>\s*<\/div>/g, function (m) {
      stash.push(m);
      return "\u0000CODE" + (stash.length - 1) + "\u0000";
    });
    out = out.replace(/<pre><code[\s\S]*?<\/code>\s*<\/pre>/g, function (m) {
      stash.push(m);
      return "\u0000CODE" + (stash.length - 1) + "\u0000";
    });
    // كود سطري
    out = out.replace(/<code>[^<]*<\/code>/g, function (m) {
      stash.push(m);
      return "\u0000CODE" + (stash.length - 1) + "\u0000";
    });
    return { html: out, stash: stash };
  }

  function restoreCode(html, stash) {
    return html.replace(/\u0000CODE(\d+)\u0000/g, function (m, i) {
      return stash[Number(i)] || "";
    });
  }

  /* ---------- استبدال كل الروابط ببطاقات ---------- */
  const MARKDOWN_LINK = /\[([^\]\n]{1,300})\]\((https?:\/\/[^)\s]{4,2000})\)/g;
  const BARE_URL = /https?:\/\/[^\s<>"'\)\]\u0000]{4,2000}/g;

  function replaceLinksWithCards(html) {
    if (typeof html !== "string" || !html) return html || "";
    if (/https?:\/\//i.test(html) === false) return html;

    const extracted = extractCode(html);
    let out = extracted.html;
    const cards = [];

    function toCard(url, label) {
      const token = "\u0000CARD" + cards.length + "\u0000";
      cards.push(renderLinkCard(url, label));
      return token;
    }

    // 1) روابط ماركداون [عنوان](رابط)
    out = out.replace(MARKDOWN_LINK, function (m, label, url) {
      return toCard(url, label);
    });

    // 2) روابط عارية
    out = out.replace(BARE_URL, function (url) {
      return toCard(url, "");
    });

    // إدراج البطاقات (استبدال مباشر — البطاقة عنصر block داخل التدفق)
    out = out.replace(/\u0000CARD(\d+)\u0000/g, function (m, i) {
      return cards[Number(i)] || "";
    });

    out = restoreCode(out, extracted.stash);
    return out;
  }

  /* ---------- الفحص الحيّ للروابط عبر الخادم ---------- */
  const checkCache = new Map();   // url -> Promise<{alive, status, error}>
  const MAX_CHECKS_PER_VIEW = 4;

  function checkLink(url) {
    if (!url || typeof url !== "string") return Promise.resolve(null);
    if (checkCache.has(url)) return checkCache.get(url);

    let request = null;
    try {
      const endpoint = "/api/link-check?url=" + encodeURIComponent(url);
      request = fetch(endpoint, { method: "GET", headers: { "Accept": "application/json" } })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          return {
            alive: data && data.ok && typeof data.alive === "boolean" ? data.alive : null,
            status: data && typeof data.status === "number" ? data.status : 0,
            checked: true,
            preview: data && data.ok && data.preview
          };
        })
        .catch(function () {
          return { alive: null, status: 0, checked: true };
        });
    } catch {
      request = Promise.resolve({ alive: null, status: 0, checked: true });
    }

    checkCache.set(url, request);
    // حدّ لحجم الذاكرة: احتفظ بآخر 60 نتيجة فقط
    if (checkCache.size > 60) {
      const first = checkCache.keys().next().value;
      checkCache.delete(first);
    }
    return request;
  }

  function applyCheckResult(cardEl, result) {
    const statusEl = cardEl.querySelector("[data-link-status]");
    if (!statusEl || !result) return;
    const level = cardEl.getAttribute("data-level");
    if (level === "danger") return; // لا نحسّن وضع الرابط المشبوه

    if (result.preview && typeof result.preview === "object") {
      const title = cardEl.querySelector(".aso-link-card__title");
      const description = cardEl.querySelector("[data-link-description]");
      if (title && typeof result.preview.title === "string" && result.preview.title) title.textContent = result.preview.title;
      if (description && typeof result.preview.description === "string" && result.preview.description) {
        description.textContent = result.preview.description;
        description.hidden = false;
      }
      if (typeof result.preview.image === "string") {
        try {
          const imageUrl = new URL(result.preview.image);
          const pageUrl = new URL(cardEl.getAttribute("data-url"));
          if (imageUrl.protocol === "https:" && imageUrl.hostname === pageUrl.hostname && !imageUrl.port && !imageUrl.username && !imageUrl.password) {
            const image = document.createElement("img");
            image.className = "aso-link-card__image";
            image.alt = "";
            image.loading = "lazy";
            image.referrerPolicy = "no-referrer";
            image.onerror = function () { image.remove(); };
            image.src = imageUrl.href;
            cardEl.insertBefore(image, cardEl.firstChild);
          }
        } catch { /* retain the text-only card */ }
      }
    }
    const label = statusEl.querySelector(".aso-link-card__status-label");
    const icon = statusEl.querySelector(".aso-link-card__status-icon");
    if (result.alive === true) {
      statusEl.classList.add("is-alive");
      if (label) label.textContent = "الرابط يعمل ✓";
    } else if (result.alive === false) {
      statusEl.classList.add("is-dead");
      if (icon) icon.textContent = "✕";
      if (label) label.textContent = "الرابط لا يستجيب";
    } else {
      statusEl.classList.add("is-unknown");
      if (label) label.textContent = "تعذر فحص الرابط";
    }
  }

  function scheduleLinkChecks(container) {
    if (!container || typeof container.querySelectorAll !== "function") return;
    if (typeof fetch !== "function") return;

    const cards = Array.prototype.slice.call(
      container.querySelectorAll(".aso-link-card[data-url]")
    ).filter(function (el) {
      return el.getAttribute("data-level") !== "danger" && !el.hasAttribute("data-checked");
    });

    cards.slice(0, MAX_CHECKS_PER_VIEW).forEach(function (card) {
      card.setAttribute("data-checked", "1");
      const url = card.getAttribute("data-url");
      checkLink(url).then(function (result) {
        applyCheckResult(card, result);
      });
    });
  }

  const api = {
    analyzeUrl: analyzeUrl,
    renderLinkCard: renderLinkCard,
    replaceLinksWithCards: replaceLinksWithCards,
    scheduleLinkChecks: scheduleLinkChecks,
    checkLink: checkLink,
    escapeHtml: escapeHtml,
    TRUSTED_DOMAINS: TRUSTED_DOMAINS
  };

  api._test = {
    SUSPICIOUS_TLDS: SUSPICIOUS_TLDS,
    LEVEL_META: LEVEL_META
  };

  return api;
});
