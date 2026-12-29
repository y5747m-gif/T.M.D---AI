"use strict";

/* ==========================================================
   ASO (آسو الأذرع الأخطبوطية) — Production PWA Service Worker
   - يخزّن ملفات الواجهة الأساسية فقط بحجم خفيف.
   - تخزين كل ملف على حدة حتى لا يُسقط ملف واحد التخزين كله.
   - لا يخزّن /api ولا مفاتيح ولا ردود الذكاء الاصطناعي ولا ملفات .apk.
   ========================================================== */

const CACHE_VERSION = "aso-ai-cache-v2027-charcoal-gold-r12";
const APP_SHELL = [
  "/",
  "/style.css",
  "/landing-premium.css",
  "/landing-premium.js",
  "/brand-logo.css",
  "/app.js",
  "/pwa.js",
  "/dedication-lock.js",
  "/skills-hub.css",
  "/link-cards.css",
  "/link-cards.js",
  "/countdown-2027.css",
  "/countdown-2027.js",
  "/year-countdown.css",
  "/year-countdown.js",
  "/web.webmanifest",
  "/favicon.svg",
  "/images/logo-mark.svg",
  "/images/logo-lockup.svg",
  "/images/logo-2027.svg",
  "/images/bot-spark.svg",
  "/images/icon-192.png",
  "/images/icon-512.png",
  "/command-engine.js",
  "/idle-shutter.css",
  "/idle-shutter.js",
  "/voice-chat.css",
  "/aso-wake.js",
  "/voice-chat.js"
];

const NEVER_CACHE_PREFIXES = [
  "/api/"
];

// Encrypted letters and the Android installers are always handled by the network,
// never written to an offline cache.
const NEVER_CACHE_PATHS = [
  "/dedication-letter.enc.json",
  "/soul-dedication.enc.json",
  "/Aso-AI.apk",
  "/Aso-AI-Control.apk",
  "/aso_desktop-1.0.0-py3-none-any.whl",
  "/desktop-agent/install.ps1"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => Promise.allSettled(
        APP_SHELL.map((url) => cache.add(url).catch(() => undefined))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("aso-ai-cache-") && key !== CACHE_VERSION)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isNeverCached(url) {
  if (NEVER_CACHE_PATHS.includes(url.pathname)) return true;
  if (url.pathname.toLowerCase().endsWith(".apk")) return true;
  return NEVER_CACHE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

function canCache(response) {
  return Boolean(response && response.ok && response.type === "basic");
}

// Fast navigation on repeat visits: try the network, but if it is slow or
// offline fall back straight to the cached shell instead of hanging.
async function networkFirst(request, fallbackUrl, timeoutMs = 2200) {
  const cache = await caches.open(CACHE_VERSION);
  let timeoutId;
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("navigation-timeout")), timeoutMs);
      })
    ]);
    if (canCache(response)) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    const cached = (await cache.match(request))
      || (fallbackUrl && await cache.match(fallbackUrl))
      || (await cache.match("/index.html"))
      || (await cache.match("/"));
    if (cached) return cached;
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((response) => {
      if (canCache(response)) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => cached);

  return cached || networkPromise;
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (canCache(response)) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isNeverCached(url)) {
    // Network only for AI/API calls, installers and private letters.
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "/"));
    return;
  }

  if (url.pathname === "/service-worker.js") return;

  if (/\.(?:png|jpg|jpeg|svg|webp|gif|ico)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (/\.(?:css|js|webmanifest|json|html)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
