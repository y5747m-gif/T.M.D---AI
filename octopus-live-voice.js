/* ===========================================================================
   ASO Octopus Arms — Live (direct) voice conversation
   Adds a floating "Live" control. When active, the Web Speech API keeps the
   mic open continuously (Gemini-style) and recognized speech is streamed into
   the open chat as messages — the user speaks while the conversation stays open.
   Sends into #input (app) via window.TMDAI, or #premiumInput (landing).
   =========================================================================== */
(function () {
  "use strict";

  var LABELS = {
    ar: { on: "مباشر", off: "مباشر", listening: "آسو يستمع... تحدث الآن", unsupported: "المتصفح لا يدعم الإدخال الصوتي المباشر" },
    en: { on: "Live", off: "Live", listening: "Aso is listening... speak now", unsupported: "This browser doesn't support live voice input" }
  };
  function curLang() {
    try { return localStorage.getItem("octo-lang") || document.documentElement.getAttribute("lang") || "ar"; }
    catch (_) { return document.documentElement.getAttribute("lang") || "ar"; }
  }
  function L(lang) { return LABELS[(lang || curLang()) === "en" ? "en" : "ar"]; }

  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "octo-live";
  btn.innerHTML =
    '<span class="octo-live__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></span>' +
    '<span class="octo-live__label"></span>' +
    '<span class="octo-live__dot"></span>';
  var labelEl = btn.querySelector(".octo-live__label");
  var caption = document.createElement("div");
  caption.className = "octo-live__caption";

  document.body.appendChild(btn);
  document.body.appendChild(caption);

  var recog = null, active = false, lastSent = "";

  function targetInput() {
    var appInput = document.getElementById("input");
    if (appInput && appInput.offsetParent !== null) return { input: appInput, kind: "app" };
    var land = document.getElementById("premiumInput");
    if (land && land.offsetParent !== null) return { input: land, kind: "landing" };
    if (appInput) return { input: appInput, kind: "app" };
    if (land) return { input: land, kind: "landing" };
    return null;
  }

  function send(text) {
    var t = targetInput();
    if (!t) return;
    text = (text || "").trim();
    if (!text || text === lastSent) return;
    lastSent = text;
    if (t.kind === "app" && window.TMDAI && window.TMDAI.sendMessage) {
      t.input.value = text;
      t.input.dispatchEvent(new Event("input", { bubbles: true }));
      try { window.TMDAI.sendMessage(); } catch (_) {}
    } else {
      t.input.value = text;
      t.input.dispatchEvent(new Event("input", { bubbles: true }));
      var form = document.getElementById("premiumCompose");
      if (form) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    }
  }

  function stop() {
    active = false;
    btn.classList.remove("is-on");
    caption.classList.remove("is-on");
    btn.setAttribute("aria-pressed", "false");
    if (recog) { try { recog.stop(); } catch (_) {} recog = null; }
  }

  function start() {
    if (!Recognition) {
      btn.classList.add("is-error");
      caption.textContent = L().unsupported;
      caption.classList.add("is-on");
      setTimeout(function () { caption.classList.remove("is-on"); btn.classList.remove("is-error"); }, 3200);
      return;
    }
    var lang = document.documentElement.getAttribute("lang") === "en" ? "en-US" : "ar-EG";
    var R = new Recognition();
    R.lang = lang;
    R.continuous = !/Android/i.test(navigator.userAgent);
    R.interimResults = true;
    R.maxAlternatives = 1;

    R.onresult = function (e) {
      var interim = "", finalText = "";
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript;
      }
      caption.innerHTML = '<span class="final"></span> <span class="interim"></span>';
      caption.querySelector(".final").textContent = finalText;
      caption.querySelector(".interim").textContent = interim;
      caption.classList.add("is-on");
      if (finalText) { send(finalText); }
    };
    R.onerror = function (ev) {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        stop(); caption.textContent = L().unsupported; caption.classList.add("is-on");
        setTimeout(function () { caption.classList.remove("is-on"); }, 3000);
      }
    };
    R.onend = function () { if (active) { try { R.start(); } catch (_) {} } };

    recog = R;
    active = true;
    btn.classList.add("is-on");
    btn.setAttribute("aria-pressed", "true");
    caption.textContent = L().listening;
    caption.classList.add("is-on");
    try { R.start(); } catch (_) {}
  }

  btn.addEventListener("click", function () {
    if (active) stop(); else { lastSent = ""; start(); }
  });

  // keep label in sync with language
  document.addEventListener("octo:lang", function (e) {
    var lang = (e.detail && e.detail.lang) || curLang();
    labelEl.textContent = active ? L(lang).on : L(lang).off;
    btn.setAttribute("aria-label", L(lang).off);
    if (active) caption.textContent = L(lang).listening;
  });
  labelEl.textContent = L(curLang()).off;
})();
