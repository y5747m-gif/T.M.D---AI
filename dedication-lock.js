"use strict";

/* ==========================================================
   ASO (آسو الأذرع الأخطبوطية) — private letter lock
   ----------------------------------------------------------
   The family letter never exists as readable text on the server or in
   the repository. It is stored as a single AES-256-GCM payload whose key
   is derived from the family code with PBKDF2-SHA256.

   - No backend, no environment variables: any static host can serve it.
   - The code is never stored anywhere: it only lives in the visitor's
     input and in the derived key held in memory during the unlock.
   - The same file runs in the browser (window.TMDDedicationLock) and in
     Node (require), so the tests and the build script exercise the exact
     code the site ships.
   ========================================================== */

(function attachDedicationLock(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.TMDDedicationLock = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function createDedicationLock() {
  const PAYLOAD_VERSION = 1;
  const ALGORITHM = "AES-256-GCM";
  const KDF = "PBKDF2-SHA256";
  const DEFAULT_ITERATIONS = 600000;
  const MIN_ITERATIONS = 100000;
  const MAX_ITERATIONS = 2000000;
  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const TAG_BYTES = 16;
  const MAX_PAYLOAD_BYTES = 128 * 1024;
  const AAD = new TextEncoder().encode("tmd-dedication-v1");
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  class DedicationLockError extends Error {
    constructor(code, message, cause) {
      super(message || code);
      this.name = "DedicationLockError";
      this.code = code;
      if (cause) this.cause = cause;
    }
  }

  function fail(code, message, cause) {
    throw new DedicationLockError(code, message, cause);
  }

  function subtleCrypto() {
    const subtle = typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) {
      fail("UNSUPPORTED", "المتصفح مش بيدعم فك التشفير الآمن. استخدم متصفح حديث وافتح الموقع على HTTPS.");
    }
    return subtle;
  }

  function randomBytes(length) {
    const bytes = new Uint8Array(length);
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(bytes);
      return bytes;
    }
    fail("UNSUPPORTED", "مش قادرين نولّد مفاتيح تشفير على الجهاز ده.");
  }

  /*
   * The code is forgiving about the way a human types it: extra spaces,
   * surrounding whitespace and letter case do not change the derived key.
   * Everything else does, so the key is exactly what was chosen.
   */
  function normalizeCode(value) {
    return String(value == null ? "" : value)
      .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "")
      .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const chunk = 0x8000;
    for (let index = 0; index < view.length; index += chunk) {
      binary += String.fromCharCode.apply(null, view.subarray(index, index + chunk));
    }
    if (typeof btoa === "function") return btoa(binary);
    return Buffer.from(view).toString("base64");
  }

  function base64ToBytes(value, label) {
    if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      fail("INVALID_PAYLOAD", `ملف الرسالة تالف (${label}).`);
    }
    try {
      if (typeof atob === "function") {
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        return bytes;
      }
      return new Uint8Array(Buffer.from(value, "base64"));
    } catch (error) {
      fail("INVALID_PAYLOAD", `ملف الرسالة تالف (${label}).`, error);
    }
  }

  async function deriveKey(code, salt, iterations, usage) {
    const normalized = normalizeCode(code);
    if (!normalized) fail("EMPTY_CODE", "اكتب الكود الأول.");
    const subtle = subtleCrypto();
    const baseKey = await subtle.importKey("raw", encoder.encode(normalized), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      usage
    );
  }

  function readPayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      fail("INVALID_PAYLOAD", "ملف الرسالة مش بالشكل المتوقع.");
    }
    if (payload.v !== PAYLOAD_VERSION || payload.alg !== ALGORITHM || payload.kdf !== KDF) {
      fail("INVALID_PAYLOAD", "نسخة ملف الرسالة غير مدعومة.");
    }
    if (typeof payload.data === "string" && payload.data.length > MAX_PAYLOAD_BYTES * 2) {
      fail("INVALID_PAYLOAD", "ملف الرسالة أكبر من الحد المسموح.");
    }
    const iterations = Number(payload.iterations);
    if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
      fail("INVALID_PAYLOAD", "إعدادات تشفير الرسالة غير صالحة.");
    }
    const salt = base64ToBytes(payload.salt, "salt");
    const iv = base64ToBytes(payload.iv, "iv");
    const data = base64ToBytes(payload.data, "data");
    if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || data.length < TAG_BYTES + 1) {
      fail("INVALID_PAYLOAD", "ملف الرسالة ناقص أو تالف.");
    }
    return { iterations, salt, iv, data };
  }

  async function decryptPayload(payload, code) {
    const { iterations, salt, iv, data } = readPayload(payload);
    const key = await deriveKey(code, salt, iterations, ["decrypt"]);
    let plain;
    try {
      plain = await subtleCrypto().decrypt(
        { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
        key,
        data
      );
    } catch (error) {
      // AES-GCM authenticates the payload: a failed tag means the code was
      // wrong or the file was altered. Never reveal which one it was.
      fail("WRONG_CODE", "الكود مش مظبوط، جرّب تاني.", error);
    }
    try {
      return JSON.parse(decoder.decode(plain));
    } catch (error) {
      fail("INVALID_PAYLOAD", "محتوى الرسالة مش سليم.", error);
    }
  }

  async function encryptLetter(letter, code, options) {
    const settings = options || {};
    const iterations = Number(settings.iterations || DEFAULT_ITERATIONS);
    if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
      fail("INVALID_PAYLOAD", "عدد تكرارات التشفير غير صالح.");
    }
    if (!normalizeCode(code)) fail("EMPTY_CODE", "لازم تحدد كود للرسالة قبل التشفير.");
    if (!letter || typeof letter !== "object" || Array.isArray(letter)) {
      fail("INVALID_PAYLOAD", "محتوى الرسالة لازم يكون كائن JSON.");
    }

    const salt = randomBytes(SALT_BYTES);
    const iv = randomBytes(IV_BYTES);
    const key = await deriveKey(code, salt, iterations, ["encrypt"]);
    const cipher = await subtleCrypto().encrypt(
      { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
      key,
      encoder.encode(JSON.stringify(letter))
    );

    return {
      v: PAYLOAD_VERSION,
      alg: ALGORITHM,
      kdf: KDF,
      iterations,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(cipher))
    };
  }

  async function fetchAndDecrypt(url, code, options) {
    const settings = options || {};
    const fetchImpl = settings.fetch || (typeof globalThis !== "undefined" && globalThis.fetch);
    if (typeof fetchImpl !== "function") fail("NETWORK", "مش قادرين نقرأ ملف الرسالة.");

    let response;
    try {
      response = await fetchImpl(url, {
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json" }
      });
    } catch (error) {
      fail("NETWORK", "في مشكلة اتصال. اتأكد من الإنترنت وجرّب تاني.", error);
    }
    if (!response || !response.ok) {
      fail("NETWORK", "ملف الرسالة مش موجود دلوقتي. جرّب تحديث الصفحة.", undefined);
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      fail("INVALID_PAYLOAD", "ملف الرسالة مش سليم.", error);
    }
    return decryptPayload(payload, code);
  }

  function isValidLetter(letter) {
    if (!letter || typeof letter !== "object" || Array.isArray(letter)) return false;
    if (typeof letter.title !== "string" || !letter.title.trim() || letter.title.length > 120) return false;
    if (!Array.isArray(letter.members) || letter.members.length < 1 || letter.members.length > 8) return false;
    return letter.members.every((member) =>
      member && typeof member.name === "string" && member.name.trim().length > 0 && member.name.length <= 80 &&
      Array.isArray(member.paragraphs) && member.paragraphs.length >= 1 && member.paragraphs.length <= 6 &&
      member.paragraphs.every((paragraph) =>
        typeof paragraph === "string" && paragraph.trim().length > 0 && paragraph.length <= 1800)
    );
  }

  return {
    DedicationLockError,
    normalizeCode,
    encryptLetter,
    decryptPayload,
    fetchAndDecrypt,
    isValidLetter,
    PAYLOAD_VERSION,
    ALGORITHM,
    KDF,
    DEFAULT_ITERATIONS
  };
});
