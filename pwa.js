"use strict";

/* ==========================================================
   ASO (آسو الأذرع الأخطبوطية) — PWA installer + Service Worker registration
   - لا يتعامل مع مفاتيح API أو بيانات حساسة.
   - رسالة التثبيت تفاعلية وتعمل فعليًا:
     · تثبيت حقيقي عبر beforeinstallprompt (زر «تثبيت الآن»).
     · خطوات مخصصة لكل جهاز (iOS / Android / سطح المكتب) قابلة للتعليم.
     · نسخ الرابط ومشاركته لاستكمال التثبيت من الهاتف.
     · حالة نجاح متحركة عند اكتمال التثبيت.
   ========================================================== */
(function () {
  const INSTALL_FLAG = "tmd_pwa_installed";
  const INSTALL_NOTICE_DISMISSED = "tmd_pwa_notice_dismissed";
  const SERVICE_WORKER_URL = "/service-worker.js";

  let deferredPrompt = null;
  let installMode = "hidden";
  let sheetEl = null;
  let lastFocused = null;

  const ICONS = {
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m8 12 2.5 2.5L16 9"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M9 5.5h6M10 18.5h4M12 8v5m0 0 2-2m-2 2-2-2"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5"/><path d="M6 10.5V20h12v-9.5"/><path d="M10 20v-5h4v5"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5 13.8 9 20 11l-6.2 2L12 19.5 10.2 13 4 11l6.2-2z"/></svg>'
  };

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }

  function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { /* تجاهل */ }
  }

  const isStandalone = () => {
    return Boolean(
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      window.navigator.standalone
    );
  };

  const isIOS = () => {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  };

  const isAndroid = () => /android/i.test(navigator.userAgent);

  const canUseSW = () => {
    return "serviceWorker" in navigator &&
      (window.location.protocol === "https:" || ["localhost", "127.0.0.1", "0.0.0.0"].includes(window.location.hostname));
  };

  function toast(message) {
    if (window.TMDAI && typeof window.TMDAI.showToast === "function") {
      window.TMDAI.showToast(message);
      return;
    }
    let node = document.getElementById("pwaToast");
    if (!node) {
      node = document.createElement("div");
      node.id = "pwaToast";
      node.className = "toast";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      document.body.appendChild(node);
    }
    const safeMessage = String(message || "").replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
    node.innerHTML = ICONS.check + `<span>${safeMessage}</span>`;
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 3500);
  }

  function installButtons() {
    return [
      document.getElementById("installAppBtn"),
      document.getElementById("installFromSettingsBtn"),
      document.getElementById("installWelcomeBtn"),
      document.getElementById("installLandingBtn")
    ].filter(Boolean);
  }

  function setWelcomeNoticeVisible(visible) {
    const notice = document.getElementById("pwaInstallWelcome");
    if (!notice) return;
    const installed = isStandalone() || safeGet(INSTALL_FLAG) === "1";
    const dismissed = safeGet(INSTALL_NOTICE_DISMISSED) === "1";
    notice.hidden = !visible || installed || dismissed;
  }

  function setInstallUI(mode) {
    installMode = mode;
    const installed = isStandalone() || safeGet(INSTALL_FLAG) === "1";
    const show = !installed && mode !== "hidden";
    const label = mode === "ios" ? "إضافة للشاشة" : "تثبيت التطبيق";
    const title = mode === "prompt"
      ? "تثبيت ASO (آسو الأذرع الأخطبوطية) كتطبيق"
      : "عرض تعليمات تثبيت ASO (آسو الأذرع الأخطبوطية) على هذا الجهاز";

    installButtons().forEach((button) => {
      const isWelcomeButton = button.id === "installWelcomeBtn";
      const buttonVisible = show && (!isWelcomeButton || safeGet(INSTALL_NOTICE_DISMISSED) !== "1");
      button.hidden = !buttonVisible;
      button.setAttribute("aria-hidden", buttonVisible ? "false" : "true");
      button.title = title;
      const text = button.querySelector(".topbar-btn-text") || button;
      if (text && button.id === "installAppBtn") text.textContent = label;
      if (button.id === "installFromSettingsBtn") button.innerHTML = ICONS.download + `<span>${mode === "ios" ? "طريقة الإضافة" : "تثبيت التطبيق"}</span>`;
    });

    setWelcomeNoticeVisible(show);

    const row = document.getElementById("installSettingRow");
    if (row) row.hidden = !show;
    const desc = document.getElementById("installSettingDesc");
    if (desc) {
      desc.textContent = mode === "ios"
        ? "على iPhone/iPad يتم التثبيت من زر المشاركة ثم إضافة إلى الشاشة الرئيسية."
        : "ثبّت ASO (آسو الأذرع الأخطبوطية) كتطبيق مستقل يعمل بواجهة PWA سريعة.";
    }
  }

  /* ==========================================================
     منصة الجهاز + الخطوات التفاعلية
     ========================================================== */

  function platformInfo() {
    if (isIOS()) {
      return {
        key: "ios",
        badge: "iPhone / iPad",
        lead: "على iOS لا يوجد تثبيت مباشر من المتصفح — لكن الأمر يستغرق 15 ثانية فقط عبر زر المشاركة في Safari.",
        steps: [
          { icon: ICONS.share, title: "اضغط زر المشاركة في Safari", detail: "المربع والسهم أعلى شريط Safari أو أسفله." },
          { icon: ICONS.download, title: "اختر «إضافة إلى الشاشة الرئيسية»", detail: "مرّر القائمة للأسفل حتى تجد الخيار." },
          { icon: ICONS.home, title: "اضغط «إضافة»", detail: "ستظهر أيقونة ASO (آسو الأذرع الأخطبوطية) على شاشتك الرئيسية." }
        ],
        action: "ios"
      };
    }

    if (isAndroid()) {
      return {
        key: "android",
        badge: "Android",
        lead: "يمكنك تثبيت ASO (آسو الأذرع الأخطبوطية) كتطبيق كامل على أندرويد — بدون متجر وبدون حساب.",
        steps: [
          { icon: ICONS.menu, title: "افتح قائمة المتصفح", detail: "النقاط الثلاث في أعلى Chrome أو متصفح Android." },
          { icon: ICONS.download, title: "اختر «تثبيت التطبيق»", detail: "أو «إضافة إلى الشاشة الرئيسية» حسب المتصفح." },
          { icon: ICONS.home, title: "أكّد التثبيت", detail: "ستجد أيقونة ASO (آسو الأذرع الأخطبوطية) بين تطبيقاتك فورًا." }
        ],
        action: deferredPrompt ? "prompt" : (navigator.share ? "share" : "copy")
      };
    }

    return {
      key: "desktop",
      badge: "سطح المكتب",
      lead: "ثبّت ASO (آسو الأذرع الأخطبوطية) كتطبيق مستقل يعمل في نافذة خاصة به — أو انسخ الرابط وافتحه على هاتفك.",
      steps: [
        { icon: ICONS.download, title: "اضغط «تثبيت الآن» بالأسفل", detail: "أو ابحث عن Install app / تثبيت التطبيق في قائمة المتصفح." },
        { icon: ICONS.check, title: "أكّد التثبيت من النافذة المنبثقة", detail: "Chrome و Edge يدعمان التثبيت المباشر." },
        { icon: ICONS.home, title: "سيفتح ASO (آسو الأذرع الأخطبوطية) في نافذة مستقلة", detail: "بدون شريط المتصفح ويعمل أسرع عند التشغيل التالي." }
      ],
      action: deferredPrompt ? "prompt" : (navigator.share ? "share" : "copy")
    };
  }

  function actionLabel(action) {
    switch (action) {
      case "prompt": return "تثبيت الآن";
      case "ios": return "ابدأ التعليمات";
      case "share": return "مشاركة الرابط للهاتف";
      default: return "نسخ الرابط";
    }
  }

  /* ==========================================================
     رسالة التثبيت التفاعلية (pwaInstallSheet)
     ========================================================== */

  function buildSheet() {
    const sheet = document.createElement("div");
    sheet.id = "pwaInstallSheet";
    sheet.className = "pwa-install-sheet";
    sheet.hidden = true;
    sheet.innerHTML = `
      <div class="pwa-install-card" role="dialog" aria-modal="true" aria-labelledby="pwaInstallTitle">
        <button class="pwa-install-close" type="button" aria-label="إغلاق">${ICONS.close}</button>

        <div class="pwa-hero">
          <div class="pwa-phone" aria-hidden="true">
            <div class="pwa-phone__wallpaper"></div>
            <div class="pwa-phone__icon">
              <img src="/images/icon-192.png" alt="" width="54" height="54">
            </div>
            <span class="pwa-phone__spark pwa-phone__spark--1">${ICONS.spark}</span>
            <span class="pwa-phone__spark pwa-phone__spark--2">${ICONS.spark}</span>
            <span class="pwa-phone__spark pwa-phone__spark--3">${ICONS.spark}</span>
            <div class="pwa-phone__home-bar"></div>
          </div>
          <div class="pwa-hero__copy">
            <span class="pwa-platform-badge" data-pwa-platform-badge>${ICONS.phone}<span>تثبيت على هذا الجهاز</span></span>
            <h2 id="pwaInstallTitle">ثبّت ASO (آسو الأذرع الأخطبوطية) على جهازك</h2>
            <p class="pwa-install-lead" data-pwa-lead></p>
            <ul class="pwa-feature-chips" aria-label="مزايا التطبيق المثبت">
              <li>يعمل بدون إنترنت</li>
              <li>نافذة مستقلة</li>
              <li>تحديثات فورية</li>
              <li>بدون حساب</li>
            </ul>
          </div>
        </div>

        <div class="pwa-progress" aria-live="polite">
          <div class="pwa-progress__track"><span class="pwa-progress__bar" data-pwa-progress-bar></span></div>
          <span class="pwa-progress__label" data-pwa-progress-label>الخطوة 0 من 3</span>
        </div>

        <ol class="pwa-install-steps" data-pwa-steps></ol>

        <div class="pwa-install-actions">
          <button class="pwa-install-primary" type="button" data-pwa-action>${ICONS.download}<span data-pwa-action-label>تثبيت الآن</span></button>
          <button class="pwa-install-secondary" type="button" data-pwa-copy>${ICONS.link}<span>نسخ الرابط</span></button>
        </div>
        <p class="pwa-install-apk" data-pwa-apk-wrap style="margin:12px 0 0;text-align:center;display:none"><a href="/Aso-AI-Control.apk" download="Aso-AI-Control.apk" data-pwa-apk-link style="color:#19F0C3;font-size:13px;font-weight:700;text-decoration:none">أو تنزيل ASO الكاملة لأندرويد: تحكم + شات + بث مباشر (Aso-AI-Control.apk)</a></p>
        <p class="pwa-install-note">${ICONS.lock}<span>التثبيت مجاني وبدون حساب — لا يتم تخزين أي مفاتيح API داخل التطبيق.</span></p>

        <div class="pwa-success" data-pwa-success hidden>
          <div class="pwa-success__ring" aria-hidden="true">
            <svg viewBox="0 0 72 72">
              <circle class="pwa-success__ring-track" cx="36" cy="36" r="31"/>
              <circle class="pwa-success__ring-value" cx="36" cy="36" r="31"/>
              <path class="pwa-success__check" d="M22 37.5 32 47l18-20"/>
            </svg>
            <span class="pwa-success__spark pwa-success__spark--1">${ICONS.spark}</span>
            <span class="pwa-success__spark pwa-success__spark--2">${ICONS.spark}</span>
            <span class="pwa-success__spark pwa-success__spark--3">${ICONS.spark}</span>
          </div>
          <h3>تم التثبيت بنجاح!</h3>
          <p>أصبح ASO (آسو الأذرع الأخطبوطية) جاهزًا على جهازك — افتحه من الشاشة الرئيسية في أي وقت.</p>
          <button class="btn btn-primary pwa-success__done" type="button">رائع، ابدأ الآن</button>
        </div>
      </div>
    `;
    document.body.appendChild(sheet);

    sheet.addEventListener("click", (event) => {
      if (event.target === sheet || event.target.closest(".pwa-install-close") || event.target.closest(".pwa-success__done")) {
        closeSheet();
      }
    });

    sheet.querySelector("[data-pwa-action]").addEventListener("click", handlePrimaryAction);
    sheet.querySelector("[data-pwa-copy]").addEventListener("click", () => copyAppLink(true));

    return sheet;
  }

  function renderSteps() {
    if (!sheetEl) return;
    const info = platformInfo();
    const list = sheetEl.querySelector("[data-pwa-steps]");
    if (!list) return;

    list.replaceChildren(...info.steps.map((step, index) => {
      const item = document.createElement("li");
      item.className = "pwa-step";
      item.innerHTML = `
        <button class="pwa-step__toggle" type="button" aria-pressed="false" aria-label="تعليم الخطوة ${index + 1} كمنجزة">
          <span class="pwa-step__tick">${ICONS.check}</span>
        </button>
        <span class="pwa-step__icon" aria-hidden="true">${step.icon}</span>
        <div class="pwa-step__body">
          <strong>${step.title}</strong>
          <span>${step.detail}</span>
        </div>
      `;
      item.querySelector(".pwa-step__toggle").addEventListener("click", () => {
        const done = item.classList.toggle("is-done");
        item.querySelector(".pwa-step__toggle").setAttribute("aria-pressed", done ? "true" : "false");
        updateProgress();
      });
      return item;
    }));

    updateProgress();
  }

  function updateProgress() {
    if (!sheetEl) return;
    const steps = [...sheetEl.querySelectorAll(".pwa-step")];
    const done = steps.filter((step) => step.classList.contains("is-done")).length;
    const total = steps.length || 1;
    const bar = sheetEl.querySelector("[data-pwa-progress-bar]");
    const label = sheetEl.querySelector("[data-pwa-progress-label]");
    if (bar) bar.style.width = `${Math.round((done / total) * 100)}%`;
    if (label) {
      label.textContent = done >= total && total > 0
        ? "ممتاز! أكملت كل الخطوات ✓"
        : `الخطوة ${done} من ${total}`;
    }
  }

  function renderSheet() {
    if (!sheetEl) return;
    const info = platformInfo();

    const badge = sheetEl.querySelector("[data-pwa-platform-badge] span");
    if (badge) badge.textContent = `تثبيت على ${info.badge}`;

    const lead = sheetEl.querySelector("[data-pwa-lead]");
    if (lead) lead.textContent = info.lead;

    const action = deferredPrompt ? "prompt" : info.action;
    const actionBtn = sheetEl.querySelector("[data-pwa-action]");
    const actionLabelEl = sheetEl.querySelector("[data-pwa-action-label]");
    if (actionLabelEl) actionLabelEl.textContent = actionLabel(action);
    if (actionBtn) {
      actionBtn.dataset.action = action;
      actionBtn.hidden = false;
    }

    const copyBtn = sheetEl.querySelector("[data-pwa-copy]");
    if (copyBtn) copyBtn.hidden = action === "copy";

    const apkWrap = sheetEl.querySelector("[data-pwa-apk-wrap]");
    if (apkWrap) apkWrap.style.display = isAndroid() ? "block" : "none";

    renderSteps();
  }

  function openSheet() {
    if (!sheetEl) sheetEl = buildSheet();
    if (isStandalone() || safeGet(INSTALL_FLAG) === "1") {
      toast("ASO (آسو الأذرع الأخطبوطية) مثبت بالفعل كتطبيق.");
      return;
    }

    lastFocused = document.activeElement;
    renderSheet();

    const success = sheetEl.querySelector("[data-pwa-success]");
    if (success) success.hidden = true;

    sheetEl.hidden = false;
    document.body.classList.add("pwa-sheet-open");

    const focusTarget = sheetEl.querySelector("[data-pwa-action]") || sheetEl.querySelector(".pwa-install-close");
    if (focusTarget && typeof focusTarget.focus === "function") focusTarget.focus();
  }

  function closeSheet() {
    if (!sheetEl) return;
    sheetEl.hidden = true;
    document.body.classList.remove("pwa-sheet-open");
    if (lastFocused && typeof lastFocused.focus === "function") {
      try { lastFocused.focus(); } catch (error) { /* تجاهل */ }
    }
    lastFocused = null;
  }

  /* ==========================================================
     إجراءات حقيقية: تثبيت / مشاركة / نسخ
     ========================================================== */

  // تشغيل نافذة التثبيت الأصلية فورًا داخل نقرة المستخدم (ضغطة واحدة).
  // يُستهلك beforeinstallprompt مرة واحدة فقط في Chrome، لذا نحدّث الواجهة
  // بعد النتيجة ونترك beforeinstallprompt التالي يعيد تسليح التثبيت المباشر.
  async function runNativePrompt({ fromSheet = false } = {}) {
    if (!deferredPrompt) {
      if (fromSheet && sheetEl) renderSheet();
      else openSheet();
      return false;
    }

    const promptEvent = deferredPrompt;
    deferredPrompt = null;

    try {
      // استدعاء prompt() متزامن دون await قبله لضمان بقاء صلاحية نقرة المستخدم.
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === "accepted") {
        markInstalled();
        return true;
      }

      setInstallUI(isIOS() ? "ios" : "guide");
      if (fromSheet && sheetEl && !sheetEl.hidden) {
        renderSheet();
        toast("يمكنك المتابعة من خطوات المتصفح بالأسفل أو نسخ الرابط.");
      } else {
        toast("لم يكتمل التثبيت — اضغط التثبيت لعرض خطوات سريعة للمتصفح.");
      }
      return false;
    } catch (error) {
      console.warn("PWA install prompt failed:", error?.message || error);
      setInstallUI(isIOS() ? "ios" : "guide");
      if (sheetEl && !sheetEl.hidden) renderSheet();
      openSheet();
      return false;
    }
  }

  async function handlePrimaryAction(event) {
    const button = event.currentTarget;
    const action = button.dataset.action || "copy";

    if (action === "prompt") {
      await runNativePrompt({ fromSheet: true });
      return;
    }

    if (action === "ios") {
      const stepsList = sheetEl && sheetEl.querySelector("[data-pwa-steps]");
      if (stepsList) {
        stepsList.scrollIntoView({ behavior: "smooth", block: "nearest" });
        stepsList.classList.remove("is-pulsing");
        // إعادة تشغيل التوهج حتى لو ضغط المستخدم مرتين
        void stepsList.offsetWidth;
        stepsList.classList.add("is-pulsing");
      }
      toast("اتبع الخطوات الثلاث بالأسفل — كل خطوة يمكن تعليمها عند إتمامها.");
      return;
    }

    if (action === "share" && navigator.share) {
      try {
        await navigator.share({
          title: "ASO — آسو الأذرع الأخطبوطية",
          text: "جرّب ASO (آسو الأذرع الأخطبوطية) — مساعد ذكاء اصطناعي عربي، وثبّته على هاتفك من الرابط.",
          url: window.location.href
        });
        toast("تمت مشاركة الرابط — افتحه على الهاتف وأكمل التثبيت.");
      } catch (error) {
        if (error && error.name === "AbortError") return;
        await copyAppLink(true);
      }
      return;
    }

    await copyAppLink(true);
  }

  async function copyAppLink(showToast) {
    const url = window.location.href.split("#")[0];
    let copied = false;

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch (error) { /* المتابعة للطريقة الاحتياطية */ }

    if (!copied) {
      try {
        const field = document.createElement("textarea");
        field.value = url;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.appendChild(field);
        field.select();
        copied = document.execCommand("copy");
        document.body.removeChild(field);
      } catch (error) { /* تجاهل */ }
    }

    if (copied) {
      const copyBtn = sheetEl && sheetEl.querySelector("[data-pwa-copy] span");
      if (copyBtn) {
        const original = copyBtn.textContent;
        copyBtn.textContent = "تم النسخ ✓";
        window.clearTimeout(copyAppLink.timer);
        copyAppLink.timer = window.setTimeout(() => { copyBtn.textContent = original; }, 2200);
      }
      if (showToast) toast("تم نسخ رابط التطبيق — افتحه على الهاتف وأكمل التثبيت.");
    } else if (showToast) {
      toast("تعذر النسخ تلقائيًا — انسخ الرابط من شريط العنوان يدويًا.");
    }

    return copied;
  }

  /* ==========================================================
     حالة النجاح
     ========================================================== */

  function markInstalled() {
    safeSet(INSTALL_FLAG, "1");
    deferredPrompt = null;
    setInstallUI("hidden");

    if (sheetEl && !sheetEl.hidden) {
      const success = sheetEl.querySelector("[data-pwa-success]");
      if (success) {
        success.hidden = false;
        const doneBtn = success.querySelector(".pwa-success__done");
        if (doneBtn && typeof doneBtn.focus === "function") doneBtn.focus();
      }
    }

    toast("تم تثبيت ASO (آسو الأذرع الأخطبوطية) بنجاح!");
  }

  function dismissWelcomeNotice() {
    safeSet(INSTALL_NOTICE_DISMISSED, "1");
    setWelcomeNoticeVisible(false);
  }

  function runInstallPrompt() {
    if (isStandalone() || safeGet(INSTALL_FLAG) === "1") {
      toast("ASO (آسو الأذرع الأخطبوطية) مثبت بالفعل على جهازك.");
      return;
    }
    // ضغطة واحدة للتثبيت الأصلي عند توفر beforeinstallprompt؛ وإلا نعرض
    // الإرشادات المخصصة للجهاز مباشرة (مثل iPhone عبر Safari).
    if (deferredPrompt) {
      void runNativePrompt({ fromSheet: false });
    } else {
      openSheet();
    }
  }

  /* واجهة عامة صغيرة تتيح لأي صفحة (مثل assistant.html) التثبيت فعليًا */
  window.TMDAI_PWA = {
    open: runInstallPrompt,
    openGuide: openSheet,
    isInstalled: () => isStandalone() || safeGet(INSTALL_FLAG) === "1"
  };

  function bindButtons() {
    installButtons().forEach((button) => {
      if (button.dataset.pwaBound === "1") return;
      button.dataset.pwaBound = "1";
      button.addEventListener("click", runInstallPrompt);
    });

    const dismissButton = document.getElementById("dismissInstallWelcomeBtn");
    if (dismissButton && dismissButton.dataset.pwaBound !== "1") {
      dismissButton.dataset.pwaBound = "1";
      dismissButton.addEventListener("click", dismissWelcomeNotice);
    }
  }

  function registerServiceWorker() {
    if (!canUseSW()) return;

    window.addEventListener("load", async () => {
      try {
        const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: "/" });

        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              toast("تم تجهيز تحديث جديد لـ ASO (آسو الأذرع الأخطبوطية) وسيُطبق عند إعادة فتح التطبيق.");
            }
          });
        });
      } catch (error) {
        console.warn("Service Worker registration failed:", error?.message || error);
      }
    });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
    bindButtons();
    setInstallUI("prompt");
    if (sheetEl && !sheetEl.hidden) renderSheet();
  });

  window.addEventListener("appinstalled", () => {
    markInstalled();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sheetEl && !sheetEl.hidden) {
      closeSheet();
    }
  });

  // اكتشاف التثبيت مباشرة عند تغيّر وضع العرض (مثلاً iOS بعد الإضافة للشاشة)
  window.matchMedia?.("(display-mode: standalone)")?.addEventListener?.("change", (event) => {
    if (event.matches) {
      setInstallUI("hidden");
      if (sheetEl && !sheetEl.hidden) markInstalled();
    }
  });

  /* التهيئة تمر مرة واحدة فقط (قد يُطلق DOMContentLoaded أكثر من مرة). */
  let pwaInitialized = false;
  function initPwa() {
    if (pwaInitialized) return;
    pwaInitialized = true;
    bindButtons();
    if (isStandalone() || safeGet(INSTALL_FLAG) === "1") {
      setInstallUI("hidden");
    } else if (isIOS()) {
      setInstallUI("ios");
    } else {
      // Keep the welcome instruction visible even before Chrome emits
      // beforeinstallprompt; the button then opens the interactive installer.
      setInstallUI(deferredPrompt ? "prompt" : "guide");
    }
  }

  if (document.readyState === "interactive" || document.readyState === "complete") {
    initPwa();
  } else {
    document.addEventListener("DOMContentLoaded", initPwa, { once: true });
  }

  registerServiceWorker();
})();
