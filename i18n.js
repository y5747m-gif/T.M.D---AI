/* ===========================================================================
   ASO Octopus Arms — Bilingual engine (Arabic ⇄ English)
   Translates any element carrying data-i18n / data-i18n-ph / data-i18n-aria /
   data-i18n-title, flips <html dir/lang>, swaps document.title, and keeps a
   floating language switch. A MutationObserver also catches nodes added later
   (e.g. the boot overlay).
   =========================================================================== */
(function () {
  "use strict";

  var DICT = {
    ar: {
      "brand.name": "آسو الأذرع الأخطبوطية",
      "brand.text": "Aso",
      "brand.sub": "آسو الأذرع الأخطبوطية · المساعد",
      "brand.title": "ASO Octopus Arms — آسو الأذرع الأخطبوطية",
      "nav.features": "المميزات",
      "nav.experience": "التجربة",
      "nav.about": "عن آسو",
      "nav.faq": "الأسئلة الشائعة",
      "login": "الدخول",
      "startNow": "ابدأ الآن",
      "eyebrow": "ذكاء صُمم ليلهمك",
      "hero.a": "مستقبل الذكاء،",
      "hero.b": "بين يديك.",
      "hero.desc": "تعرّف على آسو الأذرع الأخطبوطية — مساعدك الذكي للمحادثة، البحث، التحليل والإبداع في مكان واحد.",
      "hero.secondary": "أفكار أكبر. خطوات أبسط. إمكانيات بلا حدود.",
      "startChat": "ابدأ المحادثة",
      "discover": "اكتشف التجربة",
      "install": "تثبيت الموقع كتطبيق",
      "install.title": "تثبيت ASO Octopus Arms (آسو الأذرع الأخطبوطية) على جهازك",
      "trust1.t": "ذكاء متقدم", "trust1.s": "لأفكار أوضح",
      "trust2.t": "تجربة عربية", "trust2.s": "بكل سلاسة",
      "trust3.t": "أدوات متنوعة", "trust3.s": "في مكان واحد",
      "chat.title": "Aso Chat",
      "chat.user": "ساعدني في تنظيم أفكاري لبدء مشروع جديد.",
      "chat.time": "مثال على محادثة مع أسو",
      "chat.name": "Aso AI",
      "chat.p1": "بكل سرور! لنبدأ بخطوات واضحة:",
      "chat.li1": "حدّد فكرتك والهدف الذي تسعى إليه.",
      "chat.li2": "تعرّف على جمهورك وما يحتاجه.",
      "chat.li3": "قسّم خطتك إلى خطوات صغيرة قابلة للتنفيذ.",
      "chat.p2": "ما الفكرة التي تفكر فيها؟",
      "compose.label": "اسأل آسو",
      "compose.placeholder": "اسأل آسو عن أي شيء...",
      "compose.submit": "انتقل للمحادثة",
      "feat1.t": "تفكير يفهم السياق", "feat1.s": "إجابات أقرب لما تحتاجه",
      "feat2.t": "مساحة لأفكارك", "feat2.s": "تجربة مصممة لك",
      "feat3.t": "إبداع بلا حدود", "feat3.s": "من الفكرة إلى الإنجاز",
      "footer.copy": "ASO OCTOPUS ARMS ©",
      "footer.tag": "صُنع بشغف للأفكار الكبيرة ✦",
      "footer.replay": "رحلة 2009 — 2027 ↗",
      "footer.android": "تطبيق أندرويد",
      "boot.hint": "آسو يستيقظ من الأعماق...",
      "meta.title": "ASO Octopus Arms | آسو الأذرع الأخطبوطية — المساعد الذكي الاحترافي",
      "lang.switch": "English",
      "live.label": "محادثة مباشرة"
    },
    en: {
      "brand.name": "ASO Octopus Arms",
      "brand.text": "Aso",
      "brand.sub": "ASO Octopus Arms · Assistant",
      "brand.title": "ASO Octopus Arms — الأذرع الأخطبوطية",
      "nav.features": "Features",
      "nav.experience": "Experience",
      "nav.about": "About Aso",
      "nav.faq": "FAQ",
      "login": "Sign in",
      "startNow": "Get started",
      "eyebrow": "Intelligence designed to inspire",
      "hero.a": "The future of intelligence,",
      "hero.b": "in your hands.",
      "hero.desc": "Meet ASO Octopus Arms — your smart assistant for chat, search, analysis and creativity, all in one place.",
      "hero.secondary": "Bigger ideas. Simpler steps. Limitless possibilities.",
      "startChat": "Start chatting",
      "discover": "Discover the experience",
      "install": "Install as an app",
      "install.title": "Install ASO Octopus Arms on your device",
      "trust1.t": "Advanced intelligence", "trust1.s": "For clearer ideas",
      "trust2.t": "Arabic-first experience", "trust2.s": "With total fluidity",
      "trust3.t": "Versatile tools", "trust3.s": "All in one place",
      "chat.title": "Aso Chat",
      "chat.user": "Help me organize my ideas for a new project.",
      "chat.time": "Example conversation with Aso",
      "chat.name": "Aso AI",
      "chat.p1": "With pleasure! Let's start with clear steps:",
      "chat.li1": "Define your idea and the goal you're aiming for.",
      "chat.li2": "Get to know your audience and what they need.",
      "chat.li3": "Break your plan into small, executable steps.",
      "chat.p2": "What idea are you thinking about?",
      "compose.label": "Ask Aso",
      "compose.placeholder": "Ask Aso anything...",
      "compose.submit": "Go to chat",
      "feat1.t": "Context-aware thinking", "feat1.s": "Answers closer to what you need",
      "feat2.t": "A space for your ideas", "feat2.s": "An experience designed for you",
      "feat3.t": "Limitless creativity", "feat3.s": "From idea to achievement",
      "footer.copy": "ASO OCTOPUS ARMS ©",
      "footer.tag": "Made with passion for big ideas ✦",
      "footer.replay": "Journey 2009 — 2027 ↗",
      "footer.android": "Android app",
      "boot.hint": "Aso is waking from the depths...",
      "meta.title": "ASO Octopus Arms | الآسو الأذرع الأخطبوطية — Professional AI Assistant",
      "lang.switch": "العربية",
      "live.label": "Live conversation"
    }
  };

  var KEY = "octo-lang";
  function getLang() {
    try { var v = localStorage.getItem(KEY); if (v === "en" || v === "ar") return v; } catch (_) {}
    return "ar";
  }
  function setLang(v) { try { localStorage.setItem(KEY, v); } catch (_) {} }

  function apply(root) {
    var lang = getLang();
    var dict = DICT[lang] || DICT.ar;
    root = root || document;
    var nodes = root.querySelectorAll ? root.querySelectorAll("[data-i18n]") : [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.getAttribute("data-i18n-done") === lang) continue;
      var key = el.getAttribute("data-i18n");
      if (dict[key] != null) el.textContent = dict[key];
      el.setAttribute("data-i18n-done", lang);
    }
    var ph = root.querySelectorAll ? root.querySelectorAll("[data-i18n-ph]") : [];
    for (var j = 0; j < ph.length; j++) {
      var k = ph[j].getAttribute("data-i18n-ph");
      if (dict[k] != null) ph[j].setAttribute("placeholder", dict[k]);
    }
    var aria = root.querySelectorAll ? root.querySelectorAll("[data-i18n-aria]") : [];
    for (var m = 0; m < aria.length; m++) {
      var a = aria[m].getAttribute("data-i18n-aria");
      if (dict[a] != null) aria[m].setAttribute("aria-label", dict[a]);
    }
    var tit = root.querySelectorAll ? root.querySelectorAll("[data-i18n-title]") : [];
    for (var n = 0; n < tit.length; n++) {
      var t = tit[n].getAttribute("data-i18n-title");
      if (dict[t] != null) tit[n].setAttribute("title", dict[t]);
    }
  }

  function applyDocument() {
    var lang = getLang();
    var dict = DICT[lang] || DICT.ar;
    var html = document.documentElement;
    html.setAttribute("lang", lang);
    html.setAttribute("dir", lang === "ar" ? "rtl" : "ltr");
    if (dict["meta.title"]) document.title = dict["meta.title"];
    var og = document.querySelector('meta[property="og:title"]');
    if (og && dict["meta.title"]) og.setAttribute("content", dict["meta.title"]);
    var tw = document.querySelector('meta[name="twitter:title"]');
    if (tw && dict["meta.title"]) tw.setAttribute("content", dict["meta.title"]);
    apply(document);
    updateSwitch();
    document.dispatchEvent(new CustomEvent("octo:lang", { detail: { lang: lang } }));
  }

  /* ---- language switch button ---- */
  var btn;
  function updateSwitch() {
    if (!btn) return;
    var lang = getLang();
    var dict = DICT[lang] || DICT.ar;
    var target = lang === "ar" ? "en" : "ar";
    btn.querySelector(".octo-lang__code").textContent = target === "en" ? "EN" : "ع";
    btn.setAttribute("title", dict["lang.switch"] || "");
    btn.setAttribute("aria-label", dict["lang.switch"] || "");
  }
  function buildSwitch() {
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "octo-lang";
    btn.innerHTML = '<span class="octo-lang__globe" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18"/></svg>' +
      '</span><span class="octo-lang__code">EN</span>';
    btn.addEventListener("click", function () {
      setLang(getLang() === "ar" ? "en" : "ar");
      applyDocument();
    });
    document.body.appendChild(btn);
  }

  /* ---- translate dynamically added nodes (boot overlay, app UI) ---- */
  function observe() {
    if (!("MutationObserver" in window)) return;
    var obs = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var k = 0; k < added.length; k++) {
          var node = added[k];
          if (node.nodeType !== 1) continue;
          if (node.matches && node.matches("[data-i18n],[data-i18n-ph],[data-i18n-aria],[data-i18n-title]")) {
            apply(node);
          }
          if (node.querySelectorAll) {
            var inner = node.querySelectorAll("[data-i18n],[data-i18n-ph],[data-i18n-aria],[data-i18n-title]");
            for (var q = 0; q < inner.length; q++) apply(inner[q]);
          }
        }
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
  }

  function init() {
    buildSwitch();
    applyDocument();
    observe();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
