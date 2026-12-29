"use strict";

/* ==========================================================
   ASO (آسو الأذرع الأخطبوطية) — the wake phrase, shared by every surface
   - «يلا يا آسو» / «أوكي آسو» بالعربية وبأشكال ما يسمعه كروم فعلًا.
   - "Yalla ya Aso" / "Okay Aso" بالإنجليزية (كتابة لاتينية).
   - تعرف لغة الكلام ليتبعها التعرف على الكلام: عربي أو إنجليزي.

   Loaded before voice-chat.js on the site and inside the phone app, so the
   floating bubble and the chat room agree on what "Yalla ya Aso" means.
   ========================================================== */

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AsoWake = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  const ARABIC = "ar-SA";
  const ENGLISH = "en-US";

  function normalizeWord(word) {
    return String(word)
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/[^\p{L}\p{N}]/gu, "");
  }

  /* The spellings come from what Chrome really returned for these phrases:
     «يلا يا اسو», «يلا يا اوسو», «اوكي اسو», «اوكي هي اسو» and, for an English
     "Okay Aso", «اوكي ياسو» and «اوكي يا سو». English speech often comes back
     in Latin script — "Yalla ya Aso", "Okay Aso", "ok aso" — so both scripts
     are matched in the same pass. */
  const CALL = "(?:يا?ل+(?:ا+|ه)|يا الله|هيا|او ?ك(?:ي+ه?|اي)?|yall?ah?|yalla|yala|ok(?:ay|ey)?|hey)";
  const NAME = "(?:(?:هي|يه|ها) )?(?:يا ?(?:او|ا|و)?سو+|(?:او|ا)سو+|(?:ya )?as[ou]+|aso)";
  const WAKE = new RegExp(`(?:^| )${CALL} ${NAME}(?= |$)`, "g");

  /** The request that follows the last wake phrase, or null when there is none. */
  function findWake(text) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const kept = [];
    let line = "";
    words.forEach((word, index) => {
      const plain = normalizeWord(word);
      if (!plain) return;
      line += (line ? " " : "") + plain;
      kept.push({ index, end: line.length });
    });

    let end = -1;
    for (const match of line.matchAll(WAKE)) end = match.index + match[0].length;
    if (end < 0) return null;

    const last = kept.find((word) => word.end >= end);
    return { rest: words.slice(last.index + 1).join(" ").replace(/^[\s،,.!؟?:؛-]+/, "") };
  }

  const GOODBYE = new Set([
    "خلاص", "خلاص اسو", "خلاص يا اسو", "خلاص شكرا", "كفايه", "كفاية", "مع السلامه", "مع السلامة",
    "شكرا", "شكرا اسو", "شكرا يا اسو", "الغاء", "اقفل", "stop"
  ]);

  function isGoodbye(text) {
    return GOODBYE.has(String(text).split(/\s+/).map(normalizeWord).filter(Boolean).join(" "));
  }

  /* ---------- Which language is being spoken ---------- */

  /** "ar", "en", "mixed", or "" for no letters at all. */
  function scriptOf(text) {
    const value = String(text || "");
    const arabic = (value.match(/[\u0600-\u06FF]/g) || []).length;
    const latin = (value.match(/[A-Za-z]/g) || []).length;
    if (arabic && latin) return arabic >= latin * 2 ? "ar" : latin >= arabic * 2 ? "en" : "mixed";
    return arabic ? "ar" : latin ? "en" : "";
  }

  /** The language the next recognition session should listen in. */
  function languageFor(text, fallback = ARABIC) {
    const script = scriptOf(text);
    if (script === "en") return ENGLISH;
    if (script === "ar" || script === "mixed") return ARABIC;
    return fallback === ENGLISH ? ENGLISH : ARABIC;
  }

  /** A transcript is worth switching languages for only when it has letters. */
  function learnedLanguage(text, current = ARABIC) {
    return languageFor(text, current);
  }

  function phraseLabel(lang) {
    return lang === ENGLISH ? "“Yalla ya Aso” or “Okay Aso”" : "«يلا يا آسو» أو «أوكي آسو»";
  }

  return {
    ARABIC,
    ENGLISH,
    normalizeWord,
    findWake,
    isGoodbye,
    scriptOf,
    languageFor,
    learnedLanguage,
    phraseLabel,
    WAKE
  };
});
