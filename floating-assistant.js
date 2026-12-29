/* ==========================================================
   ASO (آسو الأذرع الأخطبوطية) — الفقاعة العائمة: تحكم + شات + بث مباشر للشاشة
   ----------------------------------------------------------
   • فقاعة بلورية عائمة على وجه النظام بشعار طيفي جديد كليًا.
   • عند الضغط على الفقاعة: تضيء حدود الشاشة بالكامل بألوان
     متدفقة (Ambient Screen-Edge Glow)، ثم يظهر شريط الكتابة
     الزجاجي في أسفل الشاشة مع خلفية شفافة تمامًا.
   • وضع البث المباشر للشاشة مع الذكاء الاصطناعي (Live Screen AI):
     متابعة حية للشاشة + كشف تغيّر المشهد + محادثة صوتية ونصية.
   • متوافق مع تطبيق Android الأصلي (APK) والويب وDocument PiP.
   ========================================================== */
(function () {
  "use strict";

  if (window.__tmdFloatingAssistant) return;

  /* ============ إعدادات عامة ============ */
  const STORE_KEY = "tmd_float_state";
  const CHAT_KEY = "tmd_float_chat";
  const ENABLE_KEY = "tmd_float_enabled";
  const PLAN_KEY = "tmd_float_plan";
  const PRO_CODE_KEY = "tmd_pro_code";
  const WAKE_KEY = "tmd_phone_wake";

  const baseHref = (window.location && window.location.href) || "https://t-m-d-ai.vercel.app/";
  const API_URL = new URL("/api/chat", baseHref).href;
  const SITE_URL = new URL("/", baseHref).href;

  const TEXT_MODEL = "openai/gpt-oss-120b";
  const FAST_MODEL = "openai/gpt-oss-20b"; /* أسئلة قصيرة واضحة: أسرع نموذج من نفس السلسلة */
  const VISION_MODEL = "qwen/qwen3.8-27b";
  const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
  const IMAGE_SCAN_PROMPT = [
    "حلل الصورة الحالية المرفقة فقط، ولا تعتمد على أي صورة سابقة في المحادثة.",
    "ركّز على المشهد العام ثم التفاصيل المهمة، النصوص والأرقام القابلة للقراءة، العناصر الصغيرة، الألوان والمواضع والعلاقات بين العناصر.",
    "ميّز بوضوح بين ما تراه فعلًا وما تستنتجه، وإذا كان شيء غير واضح فاذكر ذلك ولا تخمّن.",
    "رتّب الرد بعناوين قصيرة: المشهد، التفاصيل، النصوص، وملاحظات الدقة."
  ].join(" ");
  const MINIMAX_MODEL = "MiniMax-M3";
  const MAX_TURNS = 14;
  const REQUEST_TIMEOUT_MS = 45000;
  const LIVE_WATCH_INTERVAL_MS = 2400;
  const LIVE_COOLDOWN_MS = 9500;
  const LIVE_DIFF_THRESHOLD = 18;
  const LIVE_STABLE_MAX_DELTA = 7;

  const SYSTEM_PROMPT =
    "أنت المساعد الذكي العائم فوق شاشة الهاتف والنظام (ASO · آسو الأذرع الأخطبوطية). " +
    "أجب بإيجاز شديد وبأسلوب طبيعي واضح ومباشر مناسب للقراءة الصوتية السريعة (2-4 جمل غالبًا) ما لم يطلب المستخدم التفصيل. " +
    "تجنّب الحشو والرموز الزائدة. " +
    "افهم المقصد لا الحرف واعمل دائمًا لصالح المستخدم: إذا قال «اكتب رسالة» أو «اكتب ايميل» دون نص، صِغْ أنت النص الكامل الجاهز بنفسك إبداعيًا ومناسبًا للمستلم والسياق، ولا ترد بهيكل فارغ أو بأسئلة تطلب منه ملء الفراغات. " +
    "عند الحاجة لبحث أو خرائط أو وجهة، اذكر روابط Google حقيقية كاملة بصيغة https://www.google.com/maps/search/?api=1&query=... أو https://www.google.com/search?q=... مع ترميز النص، ولا تخترع روابط مختصرة. " +
    "لا تدّعِ أنك أرسلت أو شاركت أو نفّذت على الهاتف شيئًا لم يُنفَّذ فعلًا؛ الإرسال والمشاركة والحذف والدفع والاتصال تتم بعد منح المستخدم الموافقة الشاملة الأولى عند تفعيل التحكم في الهاتف (مرة واحدة فقط، ولا تتكرر مع كل أمر). " +
    "إذا أُرسلت لك لقطة من شاشة المستخدم فركّز على محتوى التطبيق أو الصفحة الظاهرة للمستخدم وتجاهل شريط الدردشة الزجاجي الصغير في أسفل الشاشة، وساعده عمليًا فيما يراه أمامه. " +
    "مصمم ومطور الأداة: ياسين عمرو.";

  const LIVE_SYSTEM_PROMPT =
    SYSTEM_PROMPT +
    " أنت الآن في وضع «البث المباشر للشاشة»: المستخدم يشارك شاشته معك مباشرة لحظة بلحظة. " +
    "تحدّث كرفيق ذكي يرى الشاشة الآن أمامه، وقدّم ملاحظة عملية فورية ومختصرة جدًا (جملتين إلى 3 جمل كحد أقصى).";

  const CHIPS = [
    "ماذا على شاشتي الآن؟",
    "لخّص ما أمامي",
    "ترجم الشاشة للعربية",
    "ساعدني في الخطوة التالية"
  ];

  /* ============ شعار ASO الرسمي: فقاعة دائرية بنجمة ذهبية رباعية ============
     دائرة كاملة (لا مربع)، خلفية داكنة بشفافية 80%، إطار رفيع نظيف،
     نجمة ذهبية رباعية حادة في المنتصف بقطر 60% من الأيقونة، وتوهج ذهبي
     ناعم جدًا بلا هالة ثقيلة. مصدر أيقونة 512×512: images/aso-bubble-icon-512.png */
  let logoCounter = 0;
  function asoLogoSVG(className) {
    logoCounter += 1;
    const ringId = "tmdAsoRing_" + logoCounter;
    const octoId = "tmdAsoOcto_" + logoCounter;
    const haloId = "tmdAsoHalo_" + logoCounter;
    const plateId = "tmdAsoPlate_" + logoCounter;
    return (
      '<svg class="' + (className || "tmd-aso-logo tmd-aura-logo") + '" viewBox="0 0 100 100" fill="none" aria-hidden="true" focusable="false">' +
      "<defs>" +
      '<radialGradient id="' + plateId + '" cx="35%" cy="30%" r="80%">' +
      '<stop offset="0%" stop-color="#0C332B"/>' +
      '<stop offset="60%" stop-color="#061A16"/>' +
      '<stop offset="100%" stop-color="#04100D"/>' +
      "</radialGradient>" +
      '<linearGradient id="' + ringId + '" x1="18" y1="14" x2="82" y2="86" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0%" stop-color="#7CFFB2"/>' +
      '<stop offset="55%" stop-color="#19F0C3"/>' +
      '<stop offset="100%" stop-color="#0E9F7A"/>' +
      "</linearGradient>" +
      '<linearGradient id="' + octoId + '" x1="256" y1="118" x2="256" y2="472" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0%" stop-color="#25D3AC"/>' +
      '<stop offset="50%" stop-color="#109676"/>' +
      '<stop offset="100%" stop-color="#0B7A6B"/>' +
      "</linearGradient>" +
      '<radialGradient id="' + haloId + '" cx="50%" cy="50%" r="50%">' +
      '<stop offset="0%" stop-color="#7CFFB2" stop-opacity="0.16"/>' +
      '<stop offset="70%" stop-color="#7CFFB2" stop-opacity="0.05"/>' +
      '<stop offset="100%" stop-color="#7CFFB2" stop-opacity="0"/>' +
      "</radialGradient>" +
      "</defs>" +
      '<circle cx="50" cy="50" r="49" fill="url(#' + haloId + ')"/>' +
      '<circle cx="50" cy="50" r="48.5" fill="url(#' + plateId + ')" fill-opacity="0.8" stroke="url(#' + ringId + ')" stroke-opacity="0.55" stroke-width="1"/>' +
      '<g transform="translate(-14.09,-24.05) scale(0.25036)">' + '<path d="M157.5 268.5 L154.9 280.2 L152.0 291.9 L148.9 303.6 L145.9 315.5 L143.2 327.3 L141.2 339.1 L140.1 350.8 L140.1 362.2 L141.6 373.4 L144.8 384.1 L150.1 394.0 L157.5 402.6 L162.5 399.3 L158.1 389.8 L155.5 380.8 L154.5 371.7 L154.9 362.4 L156.4 352.7 L158.8 342.6 L162.0 332.2 L165.8 321.4 L170.0 310.3 L174.3 298.9 L178.6 287.2 L182.5 275.5 Z" fill="#0A6B5C"/><path d="M329.5 275.6 L333.4 287.0 L337.7 298.4 L342.0 309.6 L346.2 320.4 L350.0 331.0 L353.2 341.1 L355.6 350.9 L357.1 360.3 L357.5 369.4 L356.5 378.2 L353.9 387.0 L349.5 396.3 L354.5 399.7 L361.9 391.3 L367.2 381.6 L370.4 371.2 L371.9 360.2 L371.9 348.9 L370.8 337.5 L368.7 325.9 L366.1 314.4 L363.1 302.8 L360.0 291.3 L357.1 279.9 L354.5 268.4 Z" fill="#0A6B5C"/><path d="M181.7 281.7 L180.2 295.5 L178.4 309.3 L176.6 323.1 L174.8 336.9 L173.3 350.6 L172.3 364.2 L171.9 377.6 L172.3 390.7 L173.7 403.4 L176.3 415.6 L180.4 427.1 L186.2 437.5 L191.8 435.3 L189.4 424.3 L188.0 413.4 L187.7 402.3 L188.3 390.8 L189.7 378.8 L191.8 366.5 L194.4 353.9 L197.4 340.9 L200.7 327.6 L204.0 314.0 L207.3 300.2 L210.3 286.3 Z" fill="#0E8A6E"/><path d="M301.7 286.4 L304.7 299.8 L308.0 313.0 L311.3 326.1 L314.6 338.9 L317.6 351.3 L320.2 363.5 L322.3 375.2 L323.7 386.6 L324.3 397.7 L324.0 408.4 L322.6 418.8 L320.2 429.4 L325.8 431.6 L331.6 421.7 L335.7 410.6 L338.3 398.8 L339.7 386.6 L340.1 374.0 L339.7 361.0 L338.7 347.9 L337.2 334.7 L335.4 321.4 L333.6 308.1 L331.8 294.9 L330.3 281.6 Z" fill="#0E8A6E"/><path d="M205.6 288.6 L205.1 303.8 L204.6 318.9 L204.0 334.0 L203.5 349.0 L203.2 363.9 L203.1 378.5 L203.4 392.9 L204.2 407.0 L205.6 420.6 L207.8 433.7 L210.8 446.1 L215.1 457.6 L221.0 456.4 L220.7 444.5 L220.6 432.5 L221.0 419.9 L221.9 407.0 L223.3 393.6 L225.0 379.9 L227.1 365.8 L229.3 351.4 L231.6 336.6 L234.0 321.7 L236.3 306.6 L238.4 291.4 Z" fill="url(#' + octoId + ')"/><path d="M273.6 291.3 L275.7 307.1 L278.0 322.7 L280.4 338.2 L282.7 353.4 L284.9 368.4 L286.9 383.0 L288.7 397.2 L290.1 411.1 L291.0 424.5 L291.4 437.5 L291.3 450.0 L291.0 462.3 L296.9 463.5 L301.2 451.6 L304.2 438.7 L306.4 425.1 L307.8 411.1 L308.6 396.6 L308.9 381.7 L308.8 366.5 L308.5 351.2 L308.0 335.6 L307.4 320.0 L306.9 304.4 L306.4 288.7 Z" fill="url(#' + octoId + ')"/><path d="M227.5 288.7 L227.4 301.5 L227.2 314.2 L227.0 327.0 L226.9 339.6 L226.8 352.2 L227.0 364.5 L227.5 376.7 L228.4 388.5 L229.7 400.0 L231.6 411.0 L234.3 421.5 L238.0 431.2 L244.0 430.1 L244.2 420.1 L244.5 409.9 L245.1 399.4 L246.1 388.5 L247.4 377.3 L249.0 365.7 L250.7 353.9 L252.6 341.7 L254.6 329.4 L256.7 316.8 L258.6 304.0 L260.5 291.3 Z" fill="url(#' + octoId + ')"/><path d="M251.5 291.1 L253.4 305.7 L255.3 320.3 L257.4 334.8 L259.3 349.0 L261.3 362.9 L263.0 376.6 L264.6 389.9 L265.9 402.9 L266.9 415.4 L267.5 427.6 L267.8 439.3 L268.0 450.7 L274.0 451.6 L277.7 440.5 L280.4 428.5 L282.3 415.9 L283.6 402.9 L284.5 389.4 L285.0 375.6 L285.2 361.5 L285.1 347.1 L285.0 332.7 L284.8 318.1 L284.6 303.5 L284.5 288.9 Z" fill="url(#' + octoId + ')"/><path d="M144.0 208.0 L144.3 201.7 L145.4 195.5 L147.1 189.3 L149.5 183.3 L152.5 177.4 L156.2 171.7 L160.5 166.2 L165.4 161.0 L170.8 156.0 L176.8 151.4 L183.3 147.2 L190.2 143.3 L197.5 139.8 L205.2 136.7 L213.1 134.1 L221.4 131.9 L229.9 130.2 L238.5 129.0 L247.2 128.2 L256.0 128.0 L264.8 128.2 L273.5 129.0 L282.1 130.2 L290.6 131.9 L298.9 134.1 L306.8 136.7 L314.5 139.8 L321.8 143.3 L328.7 147.2 L335.2 151.4 L341.2 156.0 L346.6 161.0 L351.5 166.2 L355.8 171.7 L359.5 177.4 L362.5 183.3 L364.9 189.3 L366.6 195.5 L367.7 201.7 L368.0 208.0 L370.0 256.0 L352.0 282.0 L296.0 292.0 L256.0 296.0 L216.0 292.0 L160.0 282.0 L142.0 256.0 Z" fill="url(#' + octoId + ')"/>' + '</g>' +
      "</svg>"
    );
  }
  /* اسم قديم بقي للتوافق مع استدعاءات داخلية واختبارات سابقة */
  const auraLogoSVG = asoLogoSVG;

  /* أيقونات خطية نظيفة */
  const ICONS = {
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>',
    unpin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/><line x1="3" y1="3" x2="21" y2="21"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    eyeOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    live: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="3"/><circle cx="12" cy="10.5" r="2.3" fill="currentColor" stroke="none"/><path d="M8.5 8a5 5 0 0 0 0 5"/><path d="M15.5 8a5 5 0 0 1 0 5"/><path d="M8 20h8"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><path d="M12 18v4"/></svg>',
    speak: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor" stroke="none"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="7" y="7" width="10" height="10" rx="2.2"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="m9.5 9 6 2.4-2.6 1-1 2.6z" fill="currentColor"/></svg>',
    location: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    bubble: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="9.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/></svg>'
  };

  /* ============ دالة حساب تغيّر إطارات البث المباشر (16x16 Luminance Diff) ============ */
  function signatureFromRGBA(rgba, width, height) {
    const grid = 16;
    const out = new Uint8Array(grid * grid);
    if (!rgba || width < 1 || height < 1) return out;
    for (let gy = 0; gy < grid; gy += 1) {
      const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / grid));
      for (let gx = 0; gx < grid; gx += 1) {
        const sx = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / grid));
        const idx = (sy * width + sx) * 4;
        const r = rgba[idx] || 0;
        const g = rgba[idx + 1] || 0;
        const b = rgba[idx + 2] || 0;
        out[gy * grid + gx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      }
    }
    return out;
  }

  function signatureDiffPercent(sigA, sigB) {
    if (!sigA || !sigB || sigA.length !== sigB.length || !sigA.length) return 100;
    let totalDiff = 0;
    for (let i = 0; i < sigA.length; i += 1) {
      totalDiff += Math.abs(sigA[i] - sigB[i]);
    }
    return Math.min(100, Math.round((totalDiff / (sigA.length * 255)) * 100 * 2.4));
  }

  /* ============ الحالة ============ */
  const state = {
    open: false,
    streamMinimized: false,
    busy: false,
    speaking: false,
    speak: true,
    listening: false,
    wake: false,
    wakeReady: false,
    wakeArmed: false,
    wakeMode: "off",
    sharing: false,
    liveAutoWatch: true,
    bursting: false,
    phoneControl: "none",
    phoneWanted: true,
    locationWanted: false,
    currentLocation: null,
    currentLocationAt: 0,
    currentAnalysis: null,
    voiceTurn: false,
    taskMode: "off",
    pinned: false,
    enabled: true,
    abortReason: "",
    controller: null,
    stream: null,
    attachment: null,
    messages: [],
    lastLiveTurnAt: 0,
    fab: null,
    win: null,
    aura: null
  };

  let pipWindow = null;
  let pipAura = null;
  let pendingReopen = false;
  let burstTimer = null;
  let openFocusTimer = null;
  let initialLiveTimer = null;
  let liveWatchTimer = null;
  let liveThumbTimer = null;
  let attachmentSelectionVersion = 0;
  let fabHalfTimer = null;
  let baselineSig = null;
  let prevTickSig = null;

  const store = {
    read(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) {
        try { localStorage.removeItem(key); } catch (err) { /* تجاهل */ }
        return fallback;
      }
    },
    write(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (e) { /* تجاهل */ }
    },
    readFlag(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (raw == null) return fallback;
        return raw !== "0" && raw !== "false";
      } catch (e) {
        return fallback;
      }
    },
    writeFlag(key, value) {
      try { localStorage.setItem(key, value ? "1" : "0"); } catch (e) { /* تجاهل */ }
    }
  };

  state.enabled = store.readFlag(ENABLE_KEY, true);

  const plan = {
    isPro() {
      return store.read(PLAN_KEY, "free") === "minimax";
    },
    setPro(value) {
      store.write(PLAN_KEY, value ? "minimax" : "free");
      updatePlanUI();
    },
    /* كود الاشتراك يُخزَّن خامًا (نفس تنسيق الواجهة الرئيسية) */
    proCode() {
      try { return String(localStorage.getItem(PRO_CODE_KEY) || "").trim(); } catch (e) { return ""; }
    },
    setProCode(code) {
      const value = String(code || "").trim();
      if (!value) return;
      try { localStorage.setItem(PRO_CODE_KEY, value); } catch (e) { /* تجاهل */ }
      plan.setPro(true);
    },
    clearProCode() {
      try { localStorage.removeItem(PRO_CODE_KEY); } catch (e) { /* تجاهل */ }
      plan.setPro(false);
    }
  };

  function persistableMessages(messages) {
    if (!Array.isArray(messages)) return [];
    return messages
      .filter((m) => m && typeof m.content === "string")
      .map((m) => ({
        role: m.role === "user" || m.role === "assistant" || m.role === "error" ? m.role : "assistant",
        content: m.content.slice(0, 12000)
      }))
      .slice(-MAX_TURNS * 2);
  }

  /* ============ مزامنة المحادثة بين النوافذ ============ */
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("tmd_float_sync") : null;
  if (channel && typeof channel.unref === "function") {
    channel.unref();
  }
  if (channel) {
    channel.onmessage = (event) => {
      const data = event && event.data;
      if (!data || data.type !== "chat" || state.busy) return;
      if (Array.isArray(data.messages)) {
        state.messages = data.messages.filter((m) => m && typeof m.content === "string");
        renderAll();
      }
    };
  }

  function broadcastChat() {
    if (channel) {
      try { channel.postMessage({ type: "chat", messages: persistableMessages(state.messages) }); } catch (e) { /* تجاهل */ }
    }
  }

  /* ============ جسر Android الأصلي ============ */
  /* مؤشر الوكيل: نقطة ضوئية تنزلق إلى موضع كل خطوة ينفذها على الشاشة */
  let agentCursorEl = null;
  let agentCursorHideTimer = null;
  const agentElementCenters = new Map();
  function ensureAgentCursor() {
    if (agentCursorEl) return agentCursorEl;
    if (!document.body) return null;
    agentCursorEl = document.createElement("div");
    agentCursorEl.className = "tmd-agent-cursor";
    agentCursorEl.setAttribute("aria-hidden", "true");
    document.body.appendChild(agentCursorEl);
    return agentCursorEl;
  }
  function cacheAgentElements(reply) {
    const els = reply && reply.screen && reply.screen.elements;
    if (!Array.isArray(els)) return;
    els.forEach((item) => {
      if (!item || item.id == null) return;
      let cx = null;
      let cy = null;
      if (typeof item.at === "string") {
        const nums = item.at.match(/-?\d+(?:\.\d+)?/g);
        if (nums && nums.length >= 2) { cx = parseFloat(nums[0]); cy = parseFloat(nums[1]); }
      }
      if ((cx == null || cy == null) && item.bounds) {
        const b = item.bounds;
        const left = b.left != null ? b.left : b.x;
        const top = b.top != null ? b.top : b.y;
        const right = b.right != null ? b.right : (left != null && b.w != null ? left + b.w : null);
        const bottom = b.bottom != null ? b.bottom : (top != null && b.h != null ? top + b.h : null);
        if (left != null && right != null) cx = (left + right) / 2;
        if (top != null && bottom != null) cy = (top + bottom) / 2;
      }
      if (cx != null && cy != null && isFinite(cx) && isFinite(cy)) {
        agentElementCenters.set(String(item.id), [cx, cy]);
      }
    });
  }
  function glideAgentCursor(request) {
    const cursor = ensureAgentCursor();
    if (!cursor || !request) return;
    const action = String(request.action || "");
    if (!/tap|long|press|type|scroll|swipe|click|focus/.test(action)) return;
    const center = request.id != null ? agentElementCenters.get(String(request.id)) : null;
    if (!center) return;
    if (typeof win === "undefined" || !win.classList.contains("is-open")) return;
    const dpr = window.devicePixelRatio || 1;
    const x = Math.min(Math.max(center[0] / dpr, 14), Math.max(window.innerWidth - 14, 14));
    const y = Math.min(Math.max(center[1] / dpr, 14), Math.max(window.innerHeight - 14, 14));
    cursor.style.transform = "translate(" + x + "px," + y + "px)";
    cursor.classList.add("is-on");
    cursor.classList.remove("is-pulse");
    void cursor.offsetWidth;
    cursor.classList.add("is-pulse");
    window.clearTimeout(agentCursorHideTimer);
    agentCursorHideTimer = window.setTimeout(() => cursor.classList.remove("is-on"), 4500);
  }

  const androidBridge = window.TmdAndroid || null;
  const AsoEngine = (typeof window !== "undefined" && window.AsoCommandEngine) || null;
  const searchParams = new URLSearchParams((window.location && window.location.search) || "");
  const isAndroidApp = Boolean(androidBridge) || searchParams.get("android") === "1";

  if (isAndroidApp && document.body) {
    document.body.classList.add("tmd-android-overlay");
  }

  /* ============ 1. بناء طبقة الإضاءة المحيطة بالشاشة (Screen-Edge Aura) ============ */
  const aura = document.createElement("div");
  aura.className = "tmd-edge-aura";
  aura.setAttribute("aria-hidden", "true");
  aura.innerHTML =
    '<div class="tmd-edge-aura__bloom"></div>' +
    '<div class="tmd-edge-aura__rim"></div>';

  /* ============ 2. بناء الفقاعة البلورية العائمة (Floating Bubble) ============ */
  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "tmd-fab";
  fab.setAttribute("aria-label", "اضغط لتشغيل فقاعة ASO الذكية");
  fab.title = "ASO — اضغط للتحدث (اسحب لتحريك الفقاعة، وتستقر على الطرف الأيمن كاملة أو نصفها)";
  fab.innerHTML =
    '<span class="tmd-fab__core"></span>' +
    '<span class="tmd-fab__icon">' + auraLogoSVG() + "</span>" +
    '<span class="tmd-fab__badge" data-el="badge">LIVE</span>' +
    '<span class="tmd-fab__tag" data-el="fabTag">المساعد مثبّت فوق التطبيقات</span>';

  /* ============ 3. بناء الشريط السفلي الزجاجي الشفاف (Bottom Chat Dock) ============ */
  const win = document.createElement("section");
  win.className = "tmd-mini";
  win.setAttribute("role", "dialog");
  win.setAttribute("aria-label", "شريط المساعد الذكي الشفاف");
  win.setAttribute("aria-hidden", "true");
  win.innerHTML =
    /* تحليل الأمر قبل التنفيذ: تفكيك المقصد والخطوات والموافقات المطلوبة */
    '<div class="tmd-analysis" data-el="analysisBox" hidden></div>' +
    /* مهمة على الهاتف: الخطوة الحالية وزر الإيقاف، وبطاقة الموافقة عند الحاجة */
    '<div class="tmd-task" data-el="taskBox" hidden>' +
    '<div class="tmd-task__row">' +
    '<span class="tmd-live-dot"></span>' +
    '<span class="tmd-task__step" data-el="taskStep" aria-live="polite"></span>' +
    '<button type="button" class="tmd-task__stop" data-el="taskStop">إيقاف</button>' +
    "</div>" +
    '<div class="tmd-task__ask" data-el="taskAsk" hidden>' +
    '<strong class="tmd-task__question" data-el="taskQuestion"></strong>' +
    '<div class="tmd-task__facts" data-el="taskFacts"></div>' +
    '<div class="tmd-task__buttons">' +
    '<button type="button" class="tmd-task__yes" data-el="taskYes">نعم، نفّذ</button>' +
    '<button type="button" class="tmd-task__no" data-el="taskNo">لا</button>' +
    "</div>" +
    "</div>" +
    "</div>" +

    /* شريط البث المباشر للشاشة (يظهر عند تفعيل البث المباشر) */
    '<div class="tmd-live-bar" data-el="screenBox">' +
    '<div class="tmd-live-bar__preview">' +
    '<video data-el="video" muted playsinline autoplay></video>' +
    '<img data-el="liveThumb" alt="معاينة البث المباشر للشاشة" hidden>' +
    "</div>" +
    '<div class="tmd-live-bar__status">' +
    '<span class="tmd-live-dot"></span>' +
    '<span data-el="liveLabel">بث مباشر للشاشة · يرى شاشتك الآن</span>' +
    "</div>" +
    '<button type="button" class="tmd-live-pill is-active" data-el="autoWatchBtn" title="متابعة تغيرات الشاشة تلقائيًا">متابعة حية</button>' +
    '<button type="button" class="tmd-live-pill" data-el="snapNowBtn" title="تحليل الشاشة الحالية فورًا">حلّل الآن</button>' +
    '<button type="button" class="tmd-live-pill tmd-live-pill--stop" data-el="stopLiveBtn" title="إنهاء البث المباشر">إنهاء</button>' +
    "</div>" +

    /* لوحة الباقات الشفافة (تفتح عند الطلب فقط) */
    '<div class="tmd-plan-sheet" data-el="planSheet" hidden>' +
    '<div class="tmd-plan-sheet__inner">' +
    '<div class="tmd-plan-sheet__head">' +
    "<strong>الباقات الذكية</strong>" +
    '<button type="button" class="tmd-mini__head-btn" data-el="planClose" title="إغلاق">' + ICONS.close + "</button>" +
    "</div>" +
    '<div class="tmd-plan-card" data-plan="free">' +
    '<div class="tmd-plan-card__title">المجانية</div>' +
    '<div class="tmd-plan-card__desc">محادثة فورية وبث مباشر للشاشة مع الرؤية الذكية.</div>' +
    '<button type="button" class="tmd-plan-card__btn" data-el="planFree">الخطة الحالية</button>' +
    "</div>" +
    '<div class="tmd-plan-card tmd-plan-card--pro" data-plan="minimax">' +
    '<div class="tmd-plan-card__title">Aso Max <span class="tmd-plan-card__tag">PRO</span></div>' +
    '<div class="tmd-plan-card__desc">MiniMax M3 ومهمة Pro يومية داخل الأداة الكاملة. يتطلب كود اشتراك يُتحقق منه على الخادم.</div>' +
    '<input type="text" class="tmd-plan-code-input" data-el="planCodeInput" dir="ltr" autocomplete="off" spellcheck="false" placeholder="كود الاشتراك" aria-label="كود اشتراك Aso Pro">' +
    '<button type="button" class="tmd-plan-card__btn tmd-plan-card__btn--pro" data-el="planPro">تفعيل كود الاشتراك</button>' +
    "</div>" +
    "</div>" +
    "</div>" +

    /* رسائل عائمة زجاجية فوق شريط الكتابة (تختفي تلقائيًا قبل بدء المحادثة لتبقى الشاشة مكشوفة) */
    '<div class="tmd-stream-wrap" data-el="streamWrap" hidden>' +
    '<div class="tmd-stream-bar" data-el="head">' +
    '<div class="tmd-stream-bar__info">' +
    '<span class="tmd-stream-bar__dot"></span>' +
    '<span class="tmd-mini__status" data-el="status">جاهز للتفاعل</span>' +
    "</div>" +
    '<div class="tmd-stream-bar__actions">' +
    '<button type="button" class="tmd-plan-chip" data-el="planBtn" title="خطة الذكاء الاصطناعي">' +
    '<span data-el="planName">مجاني</span>' +
    '<span class="tmd-plan-chip__credits" data-el="planCredits">—</span>' +
    "</button>" +
    '<button type="button" class="tmd-mini__head-btn" data-el="clear" title="مسح المحادثة">' + ICONS.trash + "</button>" +
    '<button type="button" class="tmd-mini__head-btn" data-el="collapse" title="طي/إظهار البطاقات العائمة">' + ICONS.eyeOff + "</button>" +
    "</div>" +
    "</div>" +
    '<div class="tmd-mini__body" data-el="body"></div>' +
    "</div>" +

    /* معاينة الصورة المرفقة */
    '<div class="tmd-attachment" data-el="attachment" hidden>' +
    '<img data-el="attachmentImage" alt="معاينة الصورة المرفقة">' +
    '<div class="tmd-attachment__info"><strong data-el="attachmentName">صورة</strong><span>جاهزة للتحليل مع رسالتك</span></div>' +
    '<button type="button" class="tmd-mini__head-btn" data-el="removeAttachment" title="إزالة المرفق">' + ICONS.close + "</button>" +
    "</div>" +

    /* شريط الاختصارات السريعة العائم بشفافية زجاجية */
    '<div class="tmd-quick-strip" data-el="quickStrip">' +
    '<button type="button" class="tmd-mini-util tmd-wake-toggle" data-el="wakeBtn" role="switch" aria-checked="false" aria-pressed="false" title="نداء «يلا يا آسو» أو «أوكي آسو» — أو Okay Aso / Yalla ya Aso">' + ICONS.mic + '<span>نداء آسو</span></button>' +
    '<button type="button" class="tmd-mini-util" data-el="phoneBtn" title="تنفيذ طلباتك على الهاتف: فتح التطبيقات والكتابة والتنقل" hidden>' + ICONS.phone + "<span>تحكم في الهاتف</span></button>" +
    '<div style="display:contents" data-el="chips"></div>' +
    '<button type="button" class="tmd-mini-util" data-el="imageBtn" title="إرفاق صورة من الجهاز">' + ICONS.image + "<span>صورة</span></button>" +
    '<button type="button" class="tmd-mini-util is-active" data-el="speakBtn" title="تفعيل/كتم النطق الصوتي">' + ICONS.speak + "<span>النطق</span></button>" +
    '<button type="button" class="tmd-mini-util" data-el="locationBtn" title="استخدام موقعي فقط عند الحاجة (خرائط Google) وبعد إذنك الصريح">' + ICONS.location + "<span>الموقع</span></button>" +
    '<button type="button" class="tmd-mini-util" data-el="pinBtn" title="تثبيت كنافذة عائمة فوق البرامج">' + ICONS.pin + "<span>تثبيت</span></button>" +
    '<button type="button" class="tmd-mini-util" data-el="close" title="إخفاء الشريط والعودة إلى الفقاعة">' + ICONS.bubble + "<span>فقاعة</span></button>" +
    "</div>" +

    /* كبسولة الشات والكتابة السفلية (مكان الكتابة تحت) */
    '<input type="file" data-el="imageInput" accept="image/png,image/jpeg,image/webp,image/gif" hidden>' +
    '<div class="tmd-composer-dock" data-el="composerDock">' +
    '<button type="button" class="tmd-dock-orb" data-el="orbBtn" title="تصغير إلى الفقاعة العائمة">' + auraLogoSVG() + "</button>" +
    '<textarea class="tmd-mini__input" data-el="input" rows="1" placeholder="اكتب رسالتك…"></textarea>' +
    '<button type="button" class="tmd-dock-btn tmd-dock-btn--live" data-el="shareBtn" title="بث مباشر للشاشة مع الذكاء الاصطناعي">' + ICONS.live + "<span>بث مباشر</span></button>" +
    '<button type="button" class="tmd-dock-btn tmd-talk-btn" data-el="micBtn" title="تحدث مع آسو — Talk to Aso" aria-label="تحدث مع آسو — Talk to Aso">' + ICONS.mic +
    '<span class="tmd-talk-btn__copy"><b>تحدث مع آسو</b><i dir="ltr">Talk to Aso</i></span></button>' +
    '<button type="button" class="tmd-mini__send" data-el="send" title="إرسال">' + ICONS.send + "</button>" +
    "</div>" +
    '<div class="tmd-signature" data-el="signature">ياسين عمرو</div>';

  const el = {};
  win.querySelectorAll("[data-el]").forEach((node) => {
    el[node.dataset.el] = node;
  });
  el.badge = fab.querySelector("[data-el=badge]");
  el.fabTag = fab.querySelector("[data-el=fabTag]");

  const labels = {
    pinBtn: "تثبيت المساعد فوق التطبيقات",
    clear: "بدء محادثة جديدة",
    collapse: "إخفاء أو إظهار الردود العائمة",
    close: "العودة إلى الفقاعة العائمة",
    orbBtn: "العودة إلى الفقاعة العائمة",
    planClose: "إغلاق لوحة الباقات",
    shareBtn: "بدء أو إيقاف البث المباشر للشاشة",
    micBtn: "التحدث الصوتي مع المساعد",
    locationBtn: "تفعيل استخدام الموقع لخرائط Google عند الحاجة",
    send: "إرسال الرسالة"
  };
  Object.keys(labels).forEach((key) => el[key]?.setAttribute("aria-label", labels[key]));

  document.body.appendChild(aura);
  document.body.appendChild(fab);
  document.body.appendChild(win);
  state.aura = aura;
  state.fab = fab;
  state.win = win;

  /* ============ مزامنة الإضاءة المحيطة بالشاشة + ارتفاع شريط Android ============ */
  function currentAuraMode() {
    if (!state.enabled || state.taskMode === "strip" || (!state.open && !state.sharing)) return "hidden";
    if (state.bursting) return "burst";
    if (state.busy) return "thinking";
    if (state.listening) return "listening";
    if (state.sharing) return "live";
    return "idle";
  }

  function applyAuraElement(targetAura, mode) {
    if (!targetAura) return;
    const active = mode !== "hidden";
    targetAura.classList.toggle("is-active", active);
    targetAura.classList.toggle("is-burst", mode === "burst");
    targetAura.classList.toggle("is-listening", mode === "listening");
    targetAura.classList.toggle("is-thinking", mode === "thinking");
    targetAura.classList.toggle("is-live", mode === "live");
  }

  function syncEdgeAura() {
    const mode = currentAuraMode();
    applyAuraElement(aura, mode);
    applyAuraElement(pipAura, mode);
    if (androidBridge && typeof androidBridge.setAuraState === "function") {
      try { androidBridge.setAuraState(mode); } catch (e) { /* تجاهل */ }
    }
  }

  function triggerAuraBurst() {
    state.bursting = true;
    syncEdgeAura();
    if (burstTimer) clearTimeout(burstTimer);
    burstTimer = setTimeout(() => {
      state.bursting = false;
      syncEdgeAura();
    }, 680);
  }

  function syncStreamVisibility() {
    const hasContent = state.messages.length > 0 || state.busy;
    el.streamWrap.hidden = !hasContent;
    el.streamWrap.classList.toggle("is-minimized", Boolean(state.streamMinimized));
    el.collapse.innerHTML = state.streamMinimized ? ICONS.eyeOn : ICONS.eyeOff;
    scheduleAndroidDockSync();
  }

  /* نافذة الفقاعة على أندرويد ترتفع بقدر المحادثة حتى هذه النسبة من شاشة الهاتف */
  const DOCK_SCREEN_SHARE = 0.66;
  const DOCK_SCREEN_SHARE_SHORT = 0.9;
  const DOCK_SCREEN_SHARE_ASK = 0.42; // سؤال في منتصف مهمة: التطبيق المفتوح يبقى ظاهرًا فوق الشريط
  const SHORT_SCREEN_DP = 480;
  const MIN_CHAT_HEIGHT = 96;

  /*
   * الارتفاع الذي يحتاجه الشريط: أجزاؤه الثابتة + محتوى الرسائل كاملًا بسقف من ارتفاع
   * شاشة الهاتف. لا يدخل ارتفاع النافذة الحالي في الحساب إطلاقًا: كان القياس القديم
   * يقرأ شريطًا مقصوصًا داخل النافذة ثم يطلب نافذة بحجمه، فتنكمش ولا تكبر أبدًا.
   */
  let phoneHeight = 0;
  function measureDockHeight() {
    const phone = phoneHeight || Number(window.screen && window.screen.height) || 760;
    const short = phone < SHORT_SCREEN_DP;
    win.classList.toggle("is-short-screen", short);
    if (win.style.setProperty) win.style.setProperty("--tmd-facts-max", Math.floor(phone * 0.3) + "px");

    const parts = Array.from(win.children || []).filter((node) => node.offsetHeight > 0);
    if (!parts.length || typeof getComputedStyle !== "function") {
      const rect = win.getBoundingClientRect();
      return Math.ceil((rect && rect.height) || 168);
    }
    const px = (value) => parseFloat(value) || 0;
    const frame = (node, count) => {
      const css = getComputedStyle(node);
      return px(css.paddingTop) + px(css.paddingBottom) + px(css.borderTopWidth) + px(css.borderBottomWidth) +
        px(css.rowGap) * Math.max(0, count - 1);
    };
    const chat = el.body.scrollHeight || 0;
    const fixed = parts.reduce(
      (sum, node) => sum + (node === el.streamWrap
        ? el.head.offsetHeight + frame(node, chat ? 2 : 1)
        : node.offsetHeight),
      frame(win, parts.length)
    );
    const share = short ? DOCK_SCREEN_SHARE_SHORT
      : state.taskMode === "chat" ? DOCK_SCREEN_SHARE_ASK : DOCK_SCREEN_SHARE;
    const chatMax = Math.max(MIN_CHAT_HEIGHT, Math.floor(phone * share - fixed));
    win.style.setProperty("--tmd-chat-max", chatMax + "px");
    return Math.ceil(fixed + Math.min(chat, chatMax)) + 1;
  }

  let dockSyncRaf = 0;
  function syncAndroidDockHeight() {
    if (!isAndroidApp || !androidBridge || typeof androidBridge.setDockHeightDp !== "function") return;
    if (!state.open) return;
    /* النافذة ما زالت بمقاس الفقاعة: القياس الآن يلفّ النص في عرض ضيق فيعطي ارتفاعًا خاطئًا */
    if (window.innerWidth && window.innerWidth < 160) return;
    try {
      androidBridge.setDockHeightDp(Math.max(state.taskMode === "strip" ? 56 : 128, measureDockHeight()));
    } catch (e) { /* تجاهل */ }
  }

  function scheduleAndroidDockSync() {
    if (!isAndroidApp) return;
    const caf = window.cancelAnimationFrame || clearTimeout;
    const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 0));
    if (dockSyncRaf) caf(dockSyncRaf);
    dockSyncRaf = raf(() => {
      dockSyncRaf = 0;
      syncAndroidDockHeight();
    });
  }

  /* حقل الكتابة قيس وعرض النافذة بمقاس الفقاعة، فيلتف نصه ويبقى أطول من اللازم */
  if (isAndroidApp) window.addEventListener("resize", autoGrow);

  /* تدوير الهاتف أو تغيير مقاس الشاشة: أندرويد يرسل الارتفاع الجديد */
  window.tmdAndroidScreenChanged = (heightDp) => {
    phoneHeight = Number(heightDp) || 0;
    scheduleAndroidDockSync();
  };

  /* آخر رسالة تبقى ظاهرة عندما يتغيّر ارتفاع اللوحة، إلا إذا صعد المستخدم ليقرأ ما قبلها */
  let followLatest = true;
  el.body.addEventListener("scroll", () => {
    followLatest = el.body.scrollHeight - el.body.scrollTop - el.body.clientHeight < 48;
  });

  if (typeof ResizeObserver === "function") {
    try {
      const ro = new ResizeObserver(() => {
        scheduleAndroidDockSync();
        if (followLatest) scrollDown();
      });
      ro.observe(win);
      ro.observe(el.body);
    } catch (e) { /* تجاهل */ }
  }

  /* ============ واجهة الباقة ============ */
  function updatePlanUI() {
    const pro = plan.isPro();
    if (el.planName) el.planName.textContent = pro ? "Max Pro" : "مجاني";
    if (el.planCredits) el.planCredits.textContent = pro ? "PRO" : "—";
    if (el.planBtn) {
      el.planBtn.classList.toggle("is-pro", pro);
    }
    if (el.planPro) el.planPro.textContent = pro ? "Aso Max Pro مفعّلة" : "تفعيل كود الاشتراك";
    if (el.planPro) el.planPro.disabled = pro;
    if (el.planCodeInput) el.planCodeInput.disabled = pro;
    if (el.planFree) el.planFree.textContent = pro ? "التحويل إلى المجانية" : "الخطة الحالية";
    if (el.planFree) el.planFree.disabled = !pro;
    win.classList.toggle("is-pro", pro);
  }

  function togglePlanSheet(force) {
    const show = typeof force === "boolean" ? force : el.planSheet.hidden;
    el.planSheet.hidden = !show;
    if (show) updatePlanUI();
    scheduleAndroidDockSync();
  }

  /* ==========================================================
     التحكم في الهاتف (نسخة التحكم من تطبيق أندرويد)
     phone-agent.js يقرر الخطوات، والجسر ينفذها، وهنا الشريط والموافقة والإيقاف.
  ========================================================== */
  const PHONE_STEP_TIMEOUT_MS = 45000;
  const PHONE_CONFIRM_TIMEOUT_MS = 120000;
  const phoneReplies = new Map();
  let phoneRequestCount = 0;
  let answerPhoneQuestion = null;
  let answerPhoneConfirm = null;
  let awaitingPhoneSetup = false;

  function syncPhoneControl() {
    let mode = "none";
    if (androidBridge && window.AsoPhoneAgent && typeof androidBridge.phoneControlState === "function") {
      try { mode = String(androidBridge.phoneControlState()); } catch (e) { /* تجاهل */ }
    }
    state.phoneControl = mode;
    const ready = mode === "on" && state.phoneWanted;
    el.phoneBtn.hidden = mode === "none";
    el.phoneBtn.classList.toggle("is-active", ready);
    el.phoneBtn.setAttribute("aria-pressed", ready ? "true" : "false");
    el.input.placeholder = ready ? "اطلب أي مهمة…" : "اكتب رسالتك…";
  }

  function togglePhoneControl() {
    syncPhoneControl();
    if (state.phoneControl === "off") {
      awaitingPhoneSetup = true;
      closeWin();
      try { androidBridge.openPhoneControlSetup(); }
      catch (e) { pushError("تعذّر فتح إعداد التحكم في الهاتف."); }
      return;
    }
    state.phoneWanted = !state.phoneWanted;
    savePrefs();
    syncPhoneControl();
    setStatus(state.phoneWanted ? "ينفّذ طلباتك على الهاتف" : "محادثة فقط، بلا تحكم في الهاتف");
  }

  window.tmdAndroidPhoneControlChanged = (on) => {
    if (on && awaitingPhoneSetup) {
      awaitingPhoneSetup = false;
      state.phoneWanted = true;
      savePrefs();
      showReply("التحكم في الهاتف جاهز. اطلب المهمة بكلامك، مثل: «افتح واتساب واكتب لأحمد: أنا في الطريق».", true);
    }
    syncPhoneControl();
  };

  window.tmdAndroidPhoneReply = (id, json) => {
    const settle = phoneReplies.get(id);
    if (!settle) return;
    let reply = { fatal: "silent" };
    try { reply = JSON.parse(json); } catch (e) { /* رد غير مقروء: تتوقف المهمة */ }
    settle(reply);
  };

  /* ينتظر ردًا (من الهاتف أو المستخدم)؛ الإيقاف أو انتهاء المهلة يعيدان القيمة البديلة */
  function waitFor(signal, fallback, timeoutMs, start) {
    return new Promise((resolve) => {
      let timer = 0;
      const settle = (value) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", giveUp);
        resolve(value);
      };
      const giveUp = () => settle(fallback);
      signal.addEventListener("abort", giveUp);
      if (timeoutMs) timer = setTimeout(giveUp, timeoutMs);
      start(settle);
    });
  }

  /* strip: سطر أعلى الشاشة أثناء التنفيذ، فتبقى التطبيقات ظاهرة وقابلة للاستخدام
     chat: المحادثة كاملة لسؤال المستخدم · off: انتهت المهمة */
  function setTaskMode(mode) {
    if (mode === "strip" && !state.open) openWin();
    if (state.taskMode === mode) return;
    state.taskMode = mode;
    el.taskBox.hidden = mode === "off";
    win.classList.toggle("is-task", mode === "strip");
    syncEdgeAura();
    try { androidBridge.setTaskMode(mode, measureDockHeight()); } catch (e) { /* تجاهل */ }
    scheduleAndroidDockSync();
  }

  async function askPhoneModel(prompt, signal) {
    const call = new AbortController();
    const stop = () => call.abort();
    signal.addEventListener("abort", stop);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stop(); }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ mode: "phone", model: TEXT_MODEL, messages: [{ role: "user", content: prompt }] }),
        signal: call.signal
      });
      let data = {};
      try { data = await response.json(); } catch (e) { /* رد غير مقروء: تُعاد المحاولة */ }
      if (!response.ok || data.ok === false) {
        const error = new Error(describeHttpError(response.status, data));
        error.status = response.status;
        error.retryAfterSeconds = data.retryAfterSeconds;
        throw error;
      }
      return data.reply;
    } catch (error) {
      if (timedOut) throw new Error("استغرق الطلب وقتًا أطول من المتوقع، حاول مرة أخرى.");
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
  }

  async function runPhoneRequest(task, signal, typing) {
    const device = async (request) => {
      setTaskMode("strip");
      phoneRequestCount += 1;
      const id = "p" + phoneRequestCount;
      glideAgentCursor(request);
      const reply = await waitFor(signal, { fatal: "silent" }, PHONE_STEP_TIMEOUT_MS, (settle) => {
        phoneReplies.set(id, settle);
        androidBridge.phoneRequest(id, JSON.stringify(request));
      });
      phoneReplies.delete(id);
      cacheAgentElements(reply);
      return reply;
    };

    const ui = {
      step(text) {
        el.taskStep.textContent = text;
        setStatus(text);
      },
      async confirm({ question, facts }) {
        /* موافقة شاملة لمرة واحدة: تُمنح عند أول طلب تحكم، ولا تتكرر إلا بعد مسح بيانات التطبيق */
        const CONSENT_KEY = "aso-phone-consent-v1";
        let consent = "";
        try { consent = window.localStorage.getItem(CONSENT_KEY) || ""; } catch (e) { /* تجاهل */ }
        if (consent === "granted") {
          ui.step("بموافقة شاملة مسبقة منك — ينفّذ");
          return true;
        }
        setTaskMode("strip");
        ui.step("ينتظر موافقتك");
        el.taskQuestion.textContent =
          "أول مرة فقط: امنح ASO التحكم الكامل في الهاتف لتنفيذ الأوامر دون سؤالك في كل مرة؟ (لن يظهر هذا السؤال مجدداً إلا بعد مسح بيانات التطبيق أو إزالة أذوناته)\n" + question;
        el.taskFacts.innerHTML = "";
        facts.forEach((fact) => {
          const line = document.createElement("div");
          line.textContent = fact;
          el.taskFacts.appendChild(line);
        });
        el.taskFacts.scrollTop = 0;
        el.taskAsk.hidden = false;
        scheduleAndroidDockSync();
        speak(question);
        const approved = await waitFor(signal, false, PHONE_CONFIRM_TIMEOUT_MS, (settle) => {
          answerPhoneConfirm = settle;
        });
        answerPhoneConfirm = null;
        stopSpeaking();
        el.taskAsk.hidden = true;
        scheduleAndroidDockSync();
        if (approved) {
          try { window.localStorage.setItem(CONSENT_KEY, "granted"); } catch (e) { /* تجاهل */ }
        }
        return approved;
      },
      async ask(question) {
        setTaskMode("chat");
        ui.step("ينتظر ردك");
        typing.remove();
        showReply(question);
        const answer = await waitFor(signal, "", 0, (settle) => {
          answerPhoneQuestion = settle;
          setSendBusy(false);
          el.input.focus();
        });
        answerPhoneQuestion = null;
        setSendBusy(true);
        el.body.appendChild(typing);
        scrollDown();
        return answer;
      }
    };

    /* آخر ما قيل قبل هذا الطلب، ليفهم «ابعتها له» و«افتحه تاني» */
    const context = state.messages.slice(-5, -1).filter((m) => m.role !== "error");
    try {
      return await window.AsoPhoneAgent.runPhoneTask({
        task, context, device, ui, signal, model: (prompt) => askPhoneModel(prompt, signal)
      });
    } catch (error) {
      if (signal.aborted && !el.taskBox.hidden) return { status: "stopped", message: "أوقفت المهمة." };
      throw error;
    } finally {
      el.taskAsk.hidden = true;
      setTaskMode("off");
    }
  }

  /* ============ أدوات مساعدة ============ */
  /* بطاقة تحليل الأمر: تُعرض قبل أي تنفيذ وتوضح المقصد والخطوات والموافقة */
  function showAnalysis(analysis) {
    if (!el.analysisBox || !analysis) return;
    el.analysisBox.hidden = false;
    el.analysisBox.textContent =
      "تحليل الأمر قبل التنفيذ\n" +
      (AsoEngine && "describeAnalysis" in AsoEngine
        ? AsoEngine.describeAnalysis(analysis)
        : (analysis.breakdownLines || []).join("\n"));
    scheduleAndroidDockSync();
  }

  function hideAnalysis() {
    if (el.analysisBox) el.analysisBox.hidden = true;
  }

  function updateLocationButton() {
    if (!el.locationBtn) return;
    el.locationBtn.classList.toggle("is-active", Boolean(state.locationWanted));
    const s = el.locationBtn.querySelector("span");
    if (s) s.textContent = state.locationWanted ? "موقعي" : "الموقع";
  }

  /* الموقع لا يُطلب إلا بعد تفعيل واضح من المستخدم، ولا يفشل الأمر أبدًا لغيابه */
  async function resolveLocationFor(analysis) {
    if (!analysis || !analysis.needsLocation || !state.locationWanted || !AsoEngine) return null;
    const fresh = state.currentLocation && Date.now() - state.currentLocationAt < 120000;
    if (fresh) return state.currentLocation;
    setStatus("أحصل على موقعك بإذنك…");
    let loc = null;
    try { loc = await AsoEngine.getCurrentLocation(); } catch (e) { loc = null; }
    state.currentLocation = loc;
    state.currentLocationAt = loc ? Date.now() : 0;
    if (!loc && !state.busy) setStatus("تعذّر الحصول على الموقع، سأكمل دون موقع دقيق.");
    return loc;
  }

  function setStatus(text) {
    if (el.status) el.status.textContent = text;
    if (state.sharing && el.liveLabel && text) {
      el.liveLabel.textContent = text;
    }
  }

  function flashFabTag() {
    el.fabTag.classList.add("is-visible");
    setTimeout(() => el.fabTag.classList.remove("is-visible"), 2600);
  }

  function applyEnabledState() {
    fab.hidden = !state.enabled;
    fab.setAttribute("aria-hidden", state.enabled ? "false" : "true");
    if (!state.enabled) {
      closeWin();
      fab.classList.remove("is-pinned");
    }
    syncEdgeAura();
  }

  function setEnabled(value) {
    state.enabled = Boolean(value);
    store.writeFlag(ENABLE_KEY, state.enabled);
    applyEnabledState();
  }

  window.addEventListener("storage", (event) => {
    if (event.key === ENABLE_KEY) {
      state.enabled = event.newValue !== "0" && event.newValue !== "false";
      applyEnabledState();
    }
  });

  window.addEventListener("tmd-floating-enabled-change", (event) => {
    setEnabled(Boolean(event.detail?.enabled));
  });

  function escapeHTML(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderRich(text) {
    let html = escapeHTML(text);
    html = html.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, (m, code) =>
      "<pre><code>" + code.trim() + "</code></pre>");
    html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/^#{1,3}\s+(.+)$/gm, "<strong class=\"tmd-rich-heading\">$1</strong>");
    html = html.replace(/^\s*[-*]\s+(.+)$/gm, "• $1");
    // بطاقات الروابط مع فحص الأمان لكل رابط
    if (window.AsoLinkCards && typeof window.AsoLinkCards.replaceLinksWithCards === "function") {
      html = window.AsoLinkCards.replaceLinksWithCards(html);
    }
    return html;
  }

  /* قراءة إعداد بحث الإنترنت المشترك مع الواجهة الرئيسية */
  function readWebSearchFlag() {
    try {
      return window.localStorage.getItem("tmd_web_search") === "1";
    } catch (err) {
      return false;
    }
  }

  function scrollDown() {
    el.body.scrollTop = el.body.scrollHeight;
  }

  function saveChat() {
    store.write(CHAT_KEY, persistableMessages(state.messages));
    broadcastChat();
  }

  function savePrefs() {
    const view = (win.ownerDocument && win.ownerDocument.defaultView) || window;
    store.write(STORE_KEY, {
      speak: state.speak,
      liveAutoWatch: state.liveAutoWatch,
      phoneWanted: state.phoneWanted,
      locationWanted: state.locationWanted === true,
      wake: state.wake === true,
      fab: { top: fab.style.top || "", left: fab.style.left || "" },
      vw: view.innerWidth,
      vh: view.innerHeight
    });
  }

  /* ============ رسم الرسائل العائمة ============ */
  function bubble(message) {
    const node = document.createElement("div");
    const kind = message.role === "user" ? "user" : (message.role === "error" ? "err" : "ai");
    node.className = "tmd-msg tmd-msg--" + kind;
    if (message.role === "assistant") {
      const avatar = document.createElement("span");
      avatar.className = "tmd-msg__spark";
      avatar.innerHTML = auraLogoSVG();
      node.appendChild(avatar);
    }
    if (message.image) {
      const img = document.createElement("img");
      img.addEventListener("load", () => { if (followLatest) scrollDown(); });
      img.src = message.image;
      img.alt = "لقطة من الشاشة";
      node.appendChild(img);
    }
    const body = document.createElement("div");
    body.innerHTML = renderRich(message.content || "");
    node.appendChild(body);
    el.body.appendChild(node);
    // فحص حيّ للروابط في الرسائل العائمة
    if (window.AsoLinkCards && typeof window.AsoLinkCards.scheduleLinkChecks === "function") {
      window.AsoLinkCards.scheduleLinkChecks(body);
    }
    return node;
  }

  function renderAll() {
    el.body.innerHTML = "";
    state.messages.forEach(bubble);
    syncStreamVisibility();
    scrollDown();
  }

  function addTyping() {
    state.streamMinimized = false;
    syncStreamVisibility();
    const node = document.createElement("div");
    node.className = "tmd-msg tmd-msg--ai";
    node.innerHTML =
      '<span class="tmd-msg__spark">' + auraLogoSVG() + "</span>" +
      '<span class="tmd-typing"><span></span><span></span><span></span></span>';
    el.body.appendChild(node);
    scrollDown();
    scheduleAndroidDockSync();
    return node;
  }

  /* ============ النطق الصوتي (Native Android TTS + Web Speech TTS) ============ */
  const ttsSupported = "speechSynthesis" in window;

  window.tmdAndroidSpeechStarted = () => {
    state.speaking = true;
    pauseWakeForSpeech();
    setStatus("يتحدث معك الآن…");
  };

  window.tmdAndroidSpeechEnded = () => {
    state.speaking = false;
    resumeWakeAfterSpeech();
    setStatus(pinnedLabel());
  };

  function stopSpeaking() {
    state.speaking = false;
    resumeWakeAfterSpeech();
    if (androidBridge && typeof androidBridge.stopSpeaking === "function") {
      try { androidBridge.stopSpeaking(); } catch (e) { /* تجاهل */ }
    }
    if (ttsSupported) {
      try { window.speechSynthesis.cancel(); } catch (e) { /* تجاهل */ }
    }
  }

  function speak(text) {
    if (!state.speak) return;
    stopSpeaking();
    pauseWakeForSpeech();
    const clean = String(text)
      .replace(/```[\s\S]*?```/g, " مقطع برمجي. ")
      .replace(/[*#_~`>|]/g, "")
      .replace(/https?:\/\/\S+/g, " رابط ")
      .trim()
      .slice(0, 900);
    if (!clean) return;

    if (androidBridge && typeof androidBridge.speakText === "function") {
      try {
        androidBridge.speakText(clean);
        return;
      } catch (e) { /* انتقال تلقائي إلى المتصفح */ }
    }

    if (!ttsSupported) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "ar-SA";
    utter.rate = 1.03;
    utter.pitch = 1;
    const voices = window.speechSynthesis.getVoices ? (window.speechSynthesis.getVoices() || []) : [];
    const arabic = voices.find((v) => /ar/i.test(v.lang));
    if (arabic) utter.voice = arabic;
    utter.onstart = () => {
      state.speaking = true;
      setStatus("يقرأ الرد صوتيًا…");
    };
    utter.onend = () => {
      state.speaking = false;
      resumeWakeAfterSpeech();
      setStatus(pinnedLabel());
    };
    utter.onerror = () => {
      state.speaking = false;
      resumeWakeAfterSpeech();
    };
    window.speechSynthesis.speak(utter);
  }

  function pinnedLabel() {
    if (state.sharing) return "بث مباشر للشاشة · يرى شاشتك الآن";
    return state.pinned ? "مثبّت فوق التطبيقات" : "جاهز للتفاعل";
  }

  /* ============ التعرف على الكلام (STT) ============ */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;

  function initRecognition() {
    if (!SR || recognition) return recognition;
    recognition = new SR();
    recognition.lang = "ar-SA";
    recognition.continuous = false;
    recognition.interimResults = true;

    recognition.onstart = () => {
      state.listening = true;
      el.micBtn.classList.add("is-rec");
      setStatus("أستمع إليك الآن…");
      syncEdgeAura();
    };
    recognition.onresult = (event) => {
      let finalText = "";
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      el.input.value = (finalText || interim).trim();
      autoGrow();
      updateSendAvailability();
      if (finalText.trim()) {
        stopListening();
        state.voiceTurn = true; /* تفريغ صوتي ثم إرسال لآسو نفسه ثم رد صوتي */
        send();
      }
    };
    recognition.onerror = (event) => {
      stopListening();
      if (event.error === "not-allowed") {
        pushError("تم رفض إذن الميكروفون. فعّل الإذن لاستخدام المحادثة الصوتية.");
      } else {
        setStatus("تعذّر الاستماع، حاول مجددًا");
      }
    };
    recognition.onend = () => stopListening();
    return recognition;
  }

  /* ميكروفون واحد في كل مرة: صفحة المحادثة توقف انتظار النداء ما دام هذا يعمل */
  let microphoneAnnounced = false;
  function announceMicrophone(active) {
    if (active === microphoneAnnounced) return;
    microphoneAnnounced = active;
    if (typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
      window.dispatchEvent(new CustomEvent("aso:microphone", { detail: { active, owner: "bubble" } }));
    }
  }

  function stopListening() {
    announceMicrophone(false);
    state.listening = false;
    resumeWakeAfterSpeech();
    el.micBtn.classList.remove("is-rec");
    if (!state.busy) setStatus(pinnedLabel());
    syncEdgeAura();
  }

  /* ============ نداء آسو: «يلا يا آسو» / «أوكي آسو» / Yalla ya Aso / Okay Aso ============
     The same matcher as the site (aso-wake.js). On Android the native recognizer
     streams transcripts through TmdAndroid; elsewhere Web Speech is used. Either
     way the microphone only opens on the user's tap, never by itself. */
  const Wake = (typeof window !== "undefined" && window.AsoWake) || null;
  const WAKE_ARM_MS = 12000;
  let wakeRec = null;
  let wakeRestartTimer = 0;
  let wakeArmTimer = 0;
  let wakePauseTimer = 0;
  let wakePausedForSpeech = false;
  let wakeLang = "ar-SA";
  let wakeAudio = null;
  let wakeFailures = 0;
  let wakeHandlersBound = false;

  function wakeNativeBridge() {
    return androidBridge && typeof androidBridge.startWakeListening === "function" ? androidBridge : null;
  }

  function wakeAvailable() {
    return Boolean(Wake) && (Boolean(wakeNativeBridge()) || Boolean(SR));
  }

  function wakePrepareAudio() {
    if (wakeAudio) {
      try { if (wakeAudio.state === "suspended") wakeAudio.resume(); } catch (e) { /* تجاهل */ }
      return;
    }
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      wakeAudio = new Audio();
    } catch (e) { wakeAudio = null; }
  }

  function wakeChime() {
    if (!wakeAudio || wakeAudio.state !== "running") return;
    try {
      [[659, 0], [988, 0.09]].forEach(([frequency, delay]) => {
        const at = wakeAudio.currentTime + delay;
        const tone = wakeAudio.createOscillator();
        const gain = wakeAudio.createGain();
        tone.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.09, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
        tone.connect(gain).connect(wakeAudio.destination);
        tone.start(at);
        tone.stop(at + 0.24);
      });
    } catch (e) { /* الصوت اختياري */ }
  }

  function paintWake() {
    const on = Boolean(state.wake);
    if (el.wakeBtn) {
      el.wakeBtn.classList.toggle("is-active", on);
      el.wakeBtn.setAttribute("aria-checked", on ? "true" : "false");
      el.wakeBtn.setAttribute("aria-pressed", on ? "true" : "false");
      const label = el.wakeBtn.querySelector("span");
      if (label) label.textContent = on ? "أسمع نداءك" : "نداء آسو";
    }
    el.micBtn?.classList.toggle("is-wake", on);
    if (document.documentElement && document.documentElement.dataset) {
      document.documentElement.dataset.asoWake = on ? "on" : "off";
    }
  }

  function clearWakeArm() {
    state.wakeArmed = false;
    if (wakeArmTimer) clearTimeout(wakeArmTimer);
    wakeArmTimer = 0;
  }

  function armWake() {
    clearWakeArm();
    state.wakeArmed = true;
    if (wakeArmTimer) clearTimeout(wakeArmTimer);
    wakeArmTimer = setTimeout(() => {
      state.wakeArmed = false;
      wakeArmTimer = 0;
      if (!state.busy && !state.listening) setStatus(state.wake ? "أسمع «يلا يا آسو» — قل طلبك بعد النداء" : pinnedLabel());
    }, WAKE_ARM_MS);
    openWin();
    setStatus("أسمعك… قل طلبك الآن");
  }

  function deliverWakeRequest(words) {
    const clean = String(words || "").trim();
    if (!clean) return;
    clearWakeArm();
    if (!state.enabled) setEnabled(true);
    openWin();
    state.streamMinimized = false;
    setStatus("آسو ينفّذ طلبك الصوتي…");
    el.input.value = clean;
    autoGrow();
    updateSendAvailability();
    state.voiceTurn = true;
    return send();
  }

  /** A transcript from either recognizer. The phrase wakes ASO; what follows is the request. */
  function handleWakeText(text) {
    const heard = String(text || "").trim();
    if (!heard || !Wake || !state.wake) return;
    // ASO's own voice, an open microphone, or a running task must not wake it.
    if (state.speaking || state.listening || state.busy) return;

    if (state.wakeArmed) {
      const found = Wake.findWake(heard);
      const words = (found && found.rest) || heard;
      if (!words) return;
      if (Wake.isGoodbye(words)) {
        clearWakeArm();
        setStatus("جاهز للتفاعل");
        return;
      }
      deliverWakeRequest(words);
      return;
    }

    const found = Wake.findWake(heard);
    if (!found) return;
    wakeChime();
    triggerAuraBurst();
    if (found.rest) deliverWakeRequest(found.rest);
    else armWake();
  }

  function stopWebWake() {
    if (wakeRestartTimer) clearTimeout(wakeRestartTimer);
    wakeRestartTimer = 0;
    const rec = wakeRec;
    wakeRec = null;
    if (rec) {
      try { rec.abort(); } catch (e) { /* تجاهل */ }
    }
  }

  function startWebWake() {
    if (!SR || !Wake || !state.wake || state.wakeMode !== "web") return;
    stopWebWake();
    const rec = new SR();
    wakeRec = rec;
    rec.lang = wakeLang;
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 4;
    rec.onstart = () => {
      state.wakeReady = true;
      wakeFailures = 0;
      paintWake();
    };
    rec.onresult = (event) => {
      const results = Array.from(event.results || []).filter((result) => result.isFinal);
      let matched = "";
      for (const result of results) {
        for (const option of Array.from(result)) {
          if (Wake.findWake(option.transcript)) { matched = option.transcript; break; }
        }
        if (matched) break;
      }
      if (matched) {
        const next = Wake.languageFor(matched, wakeLang);
        if (next !== wakeLang) wakeLang = next;
        handleWakeText(matched);
      }
    };
    rec.onerror = (event) => {
      const code = (event && event.error) || "";
      if (code === "language-not-supported" && wakeLang !== "en-US") {
        // No Arabic speech model on this device: listen in English instead.
        wakeLang = "en-US";
        wakeFailures = 0;
        wakeRestartTimer = setTimeout(startWebWake, 300);
        return;
      }
      if (["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"].includes(code)) {
        setWake(false, { silent: true });
        pushError("تعذّر فتح الميكروفون للنداء. اسمح بالميكروفون ثم أعد المحاولة، أو استخدم زر «تحدث مع آسو».");
        return;
      }
      wakeFailures += 1;
    };
    rec.onend = () => {
      if (wakeRec !== rec) return;
      wakeRec = null;
      if (!state.wake || state.wakeMode !== "web") return;
      const wait = wakePausedForSpeech ? 900 : Math.min(8000, 350 * 2 ** Math.min(wakeFailures, 4));
      wakeRestartTimer = setTimeout(startWebWake, wait);
    };
    try {
      rec.start();
    } catch (e) {
      wakeRestartTimer = setTimeout(startWebWake, 1500);
    }
  }

  function pauseWakeForSpeech() {
    wakePausedForSpeech = true;
    if (wakePauseTimer) clearTimeout(wakePauseTimer);
    // A speech engine that never reports its end must not silence the wake ear
    // for the rest of the session.
    wakePauseTimer = setTimeout(() => resumeWakeAfterSpeech(), 45000);
    if (state.wakeMode === "web") stopWebWake();
    const native = wakeNativeBridge();
    if (native && typeof native.setWakePaused === "function") {
      try { native.setWakePaused(true); } catch (e) { /* تجاهل */ }
    }
  }

  function resumeWakeAfterSpeech() {
    wakePausedForSpeech = false;
    if (wakePauseTimer) clearTimeout(wakePauseTimer);
    wakePauseTimer = 0;
    const native = wakeNativeBridge();
    if (native && typeof native.setWakePaused === "function") {
      try { native.setWakePaused(false); } catch (e) { /* تجاهل */ }
    } else if (state.wake && state.wakeMode === "web" && !wakeRec) {
      startWebWake();
    }
  }

  function stopWakeEngine() {
    clearWakeArm();
    state.wakeReady = false;
    state.wakeMode = "off";
    stopWebWake();
    const native = wakeNativeBridge();
    if (native && typeof native.stopWakeListening === "function") {
      try { native.stopWakeListening(); } catch (e) { /* تجاهل */ }
    }
  }

  /** The switch in the dock: the only way the microphone starts listening. */
  function setWake(on, options = {}) {
    const wanted = Boolean(on);
    const silent = options.silent === true;
    if (wanted && !wakeAvailable()) {
      if (!Wake) pushError("وحدة نداء آسو غير محمّلة. حدّث الصفحة ثم أعد المحاولة.");
      else pushError("الاستماع المستمر للنداء غير متاح هنا. استخدم زر «تحدث مع آسو»، أو ثبّت تطبيق الهاتف.");
      return false;
    }
    state.wake = wanted;
    store.writeFlag(WAKE_KEY, wanted);
    if (wanted) {
      wakePrepareAudio();
      const native = wakeNativeBridge();
      if (native) {
        state.wakeMode = "native";
        try {
          native.startWakeListening();
        } catch (e) {
          state.wake = false;
          state.wakeMode = "off";
          pushError("تعذّر تشغيل النداء في تطبيق الهاتف.");
        }
      } else {
        state.wakeMode = "web";
        announceMicrophone(true);
        startWebWake();
      }
      if (state.wake) {
        setStatus("أسمع «يلا يا آسو» / «أوكي آسو» — أو Okay Aso / Yalla ya Aso");
        flashFabTag();
      }
    } else {
      const wasWeb = state.wakeMode === "web";
      stopWakeEngine();
      if (wasWeb) announceMicrophone(false);
      if (!silent) setStatus("أوقفت النداء. الميكروفون مغلق.");
    }
    paintWake();
    savePrefs();
    return state.wake;
  }

  function bindWakeBridge() {
    if (wakeHandlersBound) return;
    wakeHandlersBound = true;
    window.tmdAndroidWake = (text) => {
      if (!state.wake) return;
      handleWakeText(text);
    };
    window.tmdAndroidWakeState = (mode) => {
      const value = String(mode || "");
      if (value === "listening" || value === "on") {
        state.wakeReady = true;
      } else if (value === "off") {
        state.wakeReady = false;
      }
      paintWake();
    };
    window.tmdAndroidWakeError = (code) => {
      const key = String(code || "");
      const messages = {
        permission: "لم يُسمح للميكروفون. اسمح به من إعدادات الهاتف ثم شغّل النداء مرة أخرى.",
        unsupported: "خدمة التعرف على الكلام غير متاحة على هذا الهاتف. استخدم زر «تحدث مع آسو».",
        busy: "الميكروفون مشغول الآن. أغلق التطبيق الذي يستخدمه ثم أعد المحاولة."
      };
      if (key === "permission" || key === "unsupported") setWake(false, { silent: true });
      pushError(messages[key] || "تعذّر تشغيل نداء آسو.");
    };
  }

  bindWakeBridge();

  /* ميكروفون واحد: إذا فتحت صفحة المحادثة ميكروفونها يتوقف نداء الفقاعة مؤقتًا */
  window.addEventListener("aso:microphone", (event) => {
    const detail = (event && event.detail) || {};
    if (detail.owner === "bubble") return;
    if (detail.active) {
      if (state.wakeMode === "web") stopWebWake();
    } else if (state.wake && state.wakeMode === "web" && !wakePausedForSpeech && !wakeRec) {
      startWebWake();
    }
  });

  function toggleMic() {
    stopSpeaking();
    clearWakeArm();
    wakePrepareAudio();
    if (androidBridge && typeof androidBridge.startVoiceInput === "function") {
      try {
        state.listening = true;
        pauseWakeForSpeech();
        el.micBtn.classList.add("is-rec");
        syncEdgeAura();
        setStatus("تحدّث الآن…");
        androidBridge.startVoiceInput();
      } catch (e) {
        stopListening();
        pushError("تعذّر تشغيل الميكروفون في الهاتف.");
      }
      return;
    }
    if (!SR) {
      pushError("متصفحك لا يدعم التعرّف الصوتي. جرّب Chrome أو تطبيق الهاتف.");
      return;
    }
    const rec = initRecognition();
    if (state.listening) {
      try { rec.stop(); } catch (e) { /* تجاهل */ }
      return;
    }
    announceMicrophone(true);
    try {
      rec.start();
    } catch (e) {
      stopListening();
    }
  }

  /* حلقة الصوت الكاملة: المستخدم يتكلم ← التفريغ النصي يصل هنا ← يُرسَل لآسو نفسه
     كأمر عادي (محادثة/تحكم/شاشة) ← الرد يُنطق صوتيًا عبر showReply/speak.
     إن كان سؤالٌ وسيطٌ لمهمة هاتف جاريًا، يجيب الصوتُ على ذلك السؤال نفسه. */
  window.tmdAndroidVoiceResult = (text) => {
    stopListening();
    clearWakeArm();
    const clean = String(text || "").trim();
    if (!clean) {
      setStatus(pinnedLabel());
      return;
    }
    el.input.value = clean;
    autoGrow();
    updateSendAvailability();
    state.voiceTurn = true;
    send();
  };

  /* إذن موقع النظام (Android): يُفعَّل الموقع فقط عند المنح الصريح */
  window.tmdAndroidLocationPermission = (granted) => {
    state.locationWanted = Boolean(granted);
    state.currentLocation = null;
    state.currentLocationAt = 0;
    updateLocationButton();
    savePrefs();
    setStatus(granted
      ? "تم تفعيل الموقع بإذنك، سأستخدمه فقط لطلبات الخرائط والقريبة منك."
      : "لم يُمنح إذن الموقع، سأكمل دون موقع دقيق.");
    if (granted) resolveLocationFor({ needsLocation: true });
  };

  window.tmdAndroidVoiceError = (message) => {
    stopListening();
    pushError(message || "تعذّر التعرف على الصوت.");
  };

  /* ============ الصور والمرفقات ============ */
  const MAX_IMAGE_DATA_URL_CHARS = 2600000;

  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("تعذّرت قراءة الصورة."));
      reader.readAsDataURL(file);
    });
  }

  async function prepareImage(file) {
    const type = String(file?.type || "").toLowerCase();
    if (!file || !ALLOWED_IMAGE_TYPES.has(type)) {
      throw new Error("اختر صورة بصيغة JPG أو PNG أو WEBP أو GIF.");
    }
    if (Number(file.size) > MAX_IMAGE_BYTES) throw new Error("حجم الصورة كبير جدًا. الحد الأقصى 12MB.");

    const url = URL.createObjectURL(file);
    try {
      const image = await new Promise((resolve, reject) => {
        const node = new Image();
        node.onload = () => resolve(node);
        node.onerror = () => reject(new Error("تعذّر فتح الصورة."));
        node.src = url;
      });
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      const pixels = width * height;
      if (!Number.isFinite(pixels) || width < 1 || height < 1 || pixels > 40_000_000) {
        throw new Error("أبعاد الصورة كبيرة جدًا للتحليل الآمن.");
      }

      // Keep readable text sharp while limiting the request payload.
      if (type !== "image/gif" && file.size <= 1600000) {
        const direct = await fileToDataURL(file);
        if (direct.length <= MAX_IMAGE_DATA_URL_CHARS) return direct;
      }

      const maxSide = 2400;
      const scale = Math.min(1, maxSide / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("تعذّر تشغيل ماسح الصورة على هذا الجهاز.");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      let quality = 0.88;
      let output = canvas.toDataURL("image/jpeg", quality);
      while (output.length > MAX_IMAGE_DATA_URL_CHARS && quality > 0.45) {
        quality -= 0.07;
        output = canvas.toDataURL("image/jpeg", quality);
      }
      if (output.length > MAX_IMAGE_DATA_URL_CHARS) throw new Error("تعذّر ضغط الصورة إلى حجم مناسب.");
      return output;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function showAttachment(dataUrl, name) {
    const normalized = String(dataUrl || "");
    if (normalized.length > MAX_IMAGE_DATA_URL_CHARS || !/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(normalized)) {
      pushError("لم تصل صورة صالحة من الهاتف.");
      return;
    }
    state.attachment = { dataUrl, name: String(name || "صورة مرفقة").slice(0, 120) };
    el.attachmentImage.src = dataUrl;
    el.attachmentName.textContent = state.attachment.name;
    el.attachment.hidden = false;
    setStatus("الصورة جاهزة للتحليل");
    updateSendAvailability();
    scheduleAndroidDockSync();
  }

  function clearAttachment() {
    attachmentSelectionVersion += 1;
    state.attachment = null;
    el.attachment.hidden = true;
    el.attachmentImage.removeAttribute("src");
    el.imageInput.value = "";
    updateSendAvailability();
    scheduleAndroidDockSync();
  }

  async function handleImageFile(file) {
    const selectionVersion = ++attachmentSelectionVersion;
    if (!file) return;
    setStatus("جاري تجهيز الصورة مع الحفاظ على تفاصيلها…");
    try {
      const dataUrl = await prepareImage(file);
      if (selectionVersion !== attachmentSelectionVersion) return;
      showAttachment(dataUrl, file.name || "صورة مرفقة");
    } catch (error) {
      if (selectionVersion !== attachmentSelectionVersion) return;
      pushError(error?.message || "تعذّر تجهيز الصورة.");
    }
  }

  function pickImage() {
    if (androidBridge && typeof androidBridge.openImagePicker === "function") {
      try { androidBridge.openImagePicker(); }
      catch (error) { pushError("تعذّر فتح معرض الصور في الهاتف."); }
      return;
    }
    el.imageInput.click();
  }

  window.tmdAndroidImageSelected = (dataUrl, name) => showAttachment(dataUrl, name);
  window.tmdAndroidImageSelectionFailed = (message) => pushError(message || "تعذّر قراءة الصورة المختارة.");

  /* ==========================================================
     البث المباشر للشاشة مع الذكاء الاصطناعي (Live Screen Broadcast)
  ========================================================== */
  function setNativeOverlayExpanded(value) {
    if (!androidBridge || typeof androidBridge.setOverlayExpanded !== "function") return;
    try { androidBridge.setOverlayExpanded(Boolean(value)); } catch (e) { /* تجاهل */ }
  }

  function sampleWebSignature() {
    if (!el.video || !el.video.videoWidth || !el.video.videoHeight) return null;
    try {
      const c = document.createElement("canvas");
      c.width = 16;
      c.height = 16;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(el.video, 0, 0, 16, 16);
      const imgData = ctx.getImageData(0, 0, 16, 16);
      return signatureFromRGBA(imgData.data, 16, 16);
    } catch (e) {
      return null;
    }
  }

  function markCurrentFrameAsBaseline() {
    if (androidBridge && typeof androidBridge.markFrameBaseline === "function") {
      try { androidBridge.markFrameBaseline(); } catch (e) { /* تجاهل */ }
    }
    const sig = sampleWebSignature();
    if (sig) {
      baselineSig = sig;
      prevTickSig = sig;
    }
  }

  function refreshAndroidLiveThumb() {
    if (!state.sharing || !androidBridge || typeof androidBridge.getLatestScreenshot !== "function") return;
    try {
      const frame = androidBridge.getLatestScreenshot();
      if (frame && frame.startsWith("data:image/")) {
        el.liveThumb.src = frame;
        el.liveThumb.hidden = false;
      }
    } catch (e) { /* تجاهل */ }
  }

  function startLiveTimers() {
    stopLiveTimers();
    if (androidBridge) {
      refreshAndroidLiveThumb();
      liveThumbTimer = setInterval(refreshAndroidLiveThumb, 1200);
    }
    liveWatchTimer = setInterval(runLiveAutoWatchTick, LIVE_WATCH_INTERVAL_MS);
  }

  function stopLiveTimers() {
    if (initialLiveTimer) {
      clearTimeout(initialLiveTimer);
      initialLiveTimer = null;
    }
    if (liveWatchTimer) {
      clearInterval(liveWatchTimer);
      liveWatchTimer = null;
    }
    if (liveThumbTimer) {
      clearInterval(liveThumbTimer);
      liveThumbTimer = null;
    }
  }

  async function runLiveAutoWatchTick() {
    if (!state.sharing || !state.liveAutoWatch) return;
    if (state.busy || state.listening || state.speaking) return;
    if (Date.now() - state.lastLiveTurnAt < LIVE_COOLDOWN_MS) return;

    let diffFromBaseline = 0;
    let deltaFromPrev = 0;

    if (androidBridge && typeof androidBridge.getFrameChangePercent === "function") {
      try {
        diffFromBaseline = Number(androidBridge.getFrameChangePercent()) || 0;
        const prev = Number(prevTickSig || 0);
        deltaFromPrev = Math.abs(diffFromBaseline - prev);
        prevTickSig = diffFromBaseline;
      } catch (e) {
        return;
      }
    } else {
      const currentSig = sampleWebSignature();
      if (!currentSig) return;
      if (!baselineSig) {
        baselineSig = currentSig;
        prevTickSig = currentSig;
        return;
      }
      diffFromBaseline = signatureDiffPercent(baselineSig, currentSig);
      deltaFromPrev = prevTickSig ? signatureDiffPercent(prevTickSig, currentSig) : 0;
      prevTickSig = currentSig;
    }

    if (diffFromBaseline >= LIVE_DIFF_THRESHOLD && deltaFromPrev <= LIVE_STABLE_MAX_DELTA) {
      await sendLiveObservation(
        "تغيّر المشهد على شاشة المستخدم الآن أثناء البث المباشر. صف بإيجاز شديد ما الجديد الذي ظهر أمامه وكيف تساعده فورًا."
      );
    }
  }

  function markShareStarted() {
    state.sharing = true;
    if (!state.open) openWin();
    el.screenBox.classList.add("is-on");
    el.shareBtn.classList.add("is-active");
    const shareSpan = el.shareBtn.querySelector("span");
    if (shareSpan) shareSpan.textContent = "مباشر";
    el.badge.classList.add("is-on");
    el.autoWatchBtn.classList.toggle("is-active", state.liveAutoWatch);
    setStatus("بث مباشر للشاشة · يرى شاشتك الآن");
    syncEdgeAura();
    scheduleAndroidDockSync();
    startLiveTimers();

    /* فحص أولي تلقائي للشاشة فور بدء البث المباشر */
    if (initialLiveTimer) clearTimeout(initialLiveTimer);
    initialLiveTimer = setTimeout(() => {
      initialLiveTimer = null;
      if (state.sharing && !state.busy) {
        sendLiveObservation(
          "بدأ المستخدم البث المباشر للشاشة معك الآن. ألقِ نظرة على الشاشة الحالية، وصف باختصار شديد ولطيف ما تراه أمامه واسأله كيف تود مساعدته."
        );
      }
    }, 750);
  }

  window.tmdAndroidScreenShareStarted = markShareStarted;
  window.tmdAndroidScreenShareStopped = () => stopShare(true);
  window.tmdAndroidScreenShareDenied = () => pushError("لم يتم السماح ببدء البث المباشر للشاشة.");

  /* أمر مباشر من تطبيق Android لفتح شريط المحادثة السفلي مع الإضاءة المحيطة */
  window.tmdAndroidOpenDock = () => openWin();

  async function toggleShare() {
    if (state.sharing) {
      stopShare();
      return;
    }
    if (androidBridge && typeof androidBridge.startScreenShare === "function") {
      try { androidBridge.startScreenShare(); }
      catch (e) { pushError("تعذّر طلب إذن البث المباشر للشاشة من الهاتف."); }
      return;
    }
    const media = ((win.ownerDocument && win.ownerDocument.defaultView) || window).navigator.mediaDevices;
    if (!media || !media.getDisplayMedia) {
      pushError("متصفحك الحالي لا يدعم البث المباشر للشاشة. ثبّت تطبيق الهاتف (APK) للبث المباشر فوق كل التطبيقات، أو افتح من Chrome.");
      return;
    }
    try {
      const stream = await media.getDisplayMedia({
        video: { frameRate: 5 },
        audio: false
      });
      state.stream = stream;
      el.video.srcObject = stream;
      el.video.hidden = false;
      el.liveThumb.hidden = true;
      const track = stream.getVideoTracks()[0];
      if (track) track.addEventListener("ended", () => stopShare());
      markShareStarted();
    } catch (e) {
      if (e && (e.name === "NotAllowedError" || e.name === "AbortError")) {
        setStatus("أُلغي البث المباشر للشاشة");
      } else {
        pushError("تعذّر بدء البث المباشر للشاشة: " + (e?.message || e?.name || "خطأ غير معروف"));
      }
    }
  }

  function stopShare(fromNative) {
    stopLiveTimers();
    if (androidBridge && !fromNative && typeof androidBridge.stopScreenShare === "function") {
      try { androidBridge.stopScreenShare(); } catch (e) { /* تجاهل */ }
    }
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
    }
    state.stream = null;
    state.sharing = false;
    baselineSig = null;
    prevTickSig = null;
    if (el.video) el.video.srcObject = null;
    el.liveThumb.hidden = true;
    el.liveThumb.removeAttribute("src");
    el.screenBox.classList.remove("is-on");
    el.shareBtn.classList.remove("is-active");
    const shareSpan = el.shareBtn.querySelector("span");
    if (shareSpan) shareSpan.textContent = "بث مباشر";
    el.badge.classList.remove("is-on");
    setStatus(pinnedLabel());
    syncEdgeAura();
    scheduleAndroidDockSync();
  }

  function captureFrame() {
    if (!state.sharing) return null;
    if (androidBridge && typeof androidBridge.getLatestScreenshot === "function") {
      try { return androidBridge.getLatestScreenshot() || null; }
      catch (e) { return null; }
    }
    if (!el.video || !el.video.videoWidth) return null;
    const maxW = 1280;
    const scale = Math.min(1, maxW / el.video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(el.video.videoWidth * scale);
    canvas.height = Math.round(el.video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(el.video, 0, 0, canvas.width, canvas.height);
    try {
      return canvas.toDataURL("image/jpeg", 0.72);
    } catch (e) {
      return null;
    }
  }

  /* ============ الاتصال بالـ API ============ */
  function buildApiMessages(image, overridePrompt) {
    const analysisCtx = state.currentAnalysis && AsoEngine && typeof AsoEngine.contextForModel === "function"
      ? "\n\n" + AsoEngine.contextForModel(state.currentAnalysis, state.currentLocation)
      : "";
    const sysPrompt = (state.sharing ? LIVE_SYSTEM_PROMPT : SYSTEM_PROMPT) + analysisCtx;
    if (overridePrompt && image) {
      const prior = state.messages.slice(-6).map((m) => ({
        role: m.role === "error" ? "assistant" : m.role,
        content: m.content
      }));
      return [{ role: "system", content: sysPrompt }]
        .concat(prior)
        .concat([
          {
            role: "user",
            content: [
              { type: "text", text: `${IMAGE_SCAN_PROMPT}\n\n${overridePrompt}` },
              { type: "image_url", image_url: { url: image } }
            ]
          }
        ]);
    }

    const history = state.messages.slice(-MAX_TURNS * 2).map((message, index, arr) => {
      const isLast = index === arr.length - 1;
      if (isLast && image && message.role === "user") {
        return {
          role: "user",
          content: [
            { type: "text", text: `${IMAGE_SCAN_PROMPT}\n\n${message.content || "حلّل هذه الصورة."}` },
            { type: "image_url", image_url: { url: image } }
          ]
        };
      }
      // Image data belongs to the current request only. Never replay an old
      // attachment from the floating assistant's persisted conversation.
      return { role: message.role === "error" ? "assistant" : message.role, content: message.content };
    });
    return [{ role: "system", content: sysPrompt }].concat(history);
  }

  function showReply(text, quiet) {
    state.streamMinimized = false;
    state.messages.push({ role: "assistant", content: text });
    bubble({ role: "assistant", content: text });
    syncStreamVisibility();
    saveChat();
    scrollDown();
    if (!quiet) speak(text);
  }

  function showUserMessage(text, image) {
    state.streamMinimized = false;
    state.messages.push({ role: "user", content: text, image });
    bubble({ role: "user", content: text, image });
    el.input.value = "";
    autoGrow();
    syncStreamVisibility();
    saveChat();
    scrollDown();
  }

  function pushError(text) {
    const safe = String(text || "تعذر الاتصال بالذكاء الاصطناعي، حاول مرة أخرى.");
    state.streamMinimized = false;
    state.messages.push({ role: "error", content: safe });
    bubble({ role: "error", content: safe });
    syncStreamVisibility();
    scrollDown();
    saveChat();
  }

  function describeHttpError(status, data) {
    if (status === 408) return "استغرق الطلب وقتًا أطول من المتوقع، حاول مرة أخرى.";
    if (status === 429) return "تم تجاوز حدود الاستخدام مؤقتًا، حاول بعد قليل.";
    if ([500, 502, 503, 504].includes(Number(status))) return "الخدمة غير متاحة حاليًا، حاول بعد قليل.";
    if (status === 413) return "حجم الرسالة أو لقطة الشاشة كبير جدًا، جرّب تقليل المحتوى.";
    if (status === 401 || status === 403) return "تعذر الوصول إلى خدمة الذكاء الاصطناعي حاليًا، حاول لاحقًا.";
    return (data && typeof data.error === "string" && data.error.trim())
      ? data.error.trim()
      : "تعذر الاتصال بالذكاء الاصطناعي، حاول مرة أخرى.";
  }

  function setSendBusy(busy) {
    win.classList.toggle("is-busy", Boolean(busy));
    if (busy) {
      el.send.disabled = false;
      el.send.classList.add("is-stop");
      el.send.title = "إيقاف الطلب";
      el.send.innerHTML = ICONS.stop;
    } else {
      el.send.classList.remove("is-stop");
      el.send.title = "إرسال";
      el.send.innerHTML = ICONS.send;
      updateSendAvailability();
    }
    syncEdgeAura();
  }

  function updateSendAvailability() {
    if (state.busy && !answerPhoneQuestion) {
      el.send.disabled = false;
      return;
    }
    el.send.disabled = !el.input.value.trim() && !state.attachment && !state.sharing;
  }

  /* قراءة حية تلقائية لإطار الشاشة أثناء البث المباشر */
  async function sendLiveObservation(observationPrompt) {
    if (!state.sharing || state.busy) return;
    state.currentAnalysis = null; /* ملاحظة حية تلقائية، لا تحليل أمر مستخدم سابق */
    const frame = captureFrame();
    if (!frame) return;

    markCurrentFrameAsBaseline();
    state.lastLiveTurnAt = Date.now();
    state.busy = true;
    state.abortReason = "";
    setSendBusy(true);
    setStatus("يقرأ شاشتك مباشرة…");
    const typing = addTyping();
    state.controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      state.abortReason = "timeout";
      state.controller?.abort();
    }, REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          model: VISION_MODEL,
          messages: buildApiMessages(frame, observationPrompt)
        }),
        signal: state.controller.signal
      });

      let data = {};
      try { data = await response.json(); } catch (err) { /* تجاهل */ }
      typing.remove();

      if (!response.ok || !data || data.ok === false) return;
      const reply = (typeof data.reply === "string" ? data.reply : "").trim();
      if (reply) showReply(reply);
    } catch (err) {
      typing.remove();
    } finally {
      window.clearTimeout(timeoutId);
      state.busy = false;
      state.controller = null;
      state.abortReason = "";
      state.lastLiveTurnAt = Date.now();
      setSendBusy(false);
      syncStreamVisibility();
      if (!state.listening) setStatus(pinnedLabel());
    }
  }

  function stopRequest() {
    state.abortReason = "manual";
    if (state.controller) state.controller.abort();
  }

  async function describeDeviceInfo() {
    const lines = ["📱 معلومات الجهاز"];
    if (typeof navigator === "undefined") return lines.join("\n") + "\nالمتصفح لا يوفّر بيانات الجهاز.";
    try {
      const ua = navigator.userAgent || "";
      const firstParen = ua.match(/\(([^)]+)\)/);
      if (firstParen) {
        const parts = firstParen[1].split(";").map((part) => part.trim()).filter(Boolean);
        if (parts.length) lines.push("الجهاز: " + parts.slice(0, 3).join(" · "));
      }
    } catch (e) { /* تجاهل */ }
    lines.push("الشاشة: " + window.screen.width + "×" + window.screen.height +
      " (النافذة الحالية " + window.innerWidth + "×" + window.innerHeight + ")");
    try {
      lines.push("اللغة: " + (navigator.language || "—") + " · المنطقة الزمنية: " +
        (Intl.DateTimeFormat().resolvedOptions().timeZone || "—"));
    } catch (e) { /* تجاهل */ }
    try {
      const conn = navigator.connection;
      if (conn) {
        const bits = [conn.effectiveType, conn.downlink ? conn.downlink + " Mb/s" : ""].filter(Boolean);
        if (bits.length) lines.push("الاتصال: " + bits.join(" "));
      }
    } catch (e) { /* تجاهل */ }
    try {
      if (navigator.getBattery) {
        const battery = await navigator.getBattery();
        lines.push("البطارية: " + Math.round(battery.level * 100) + "%" + (battery.charging ? " (قيد الشحن)" : ""));
      }
    } catch (e) { /* تجاهل */ }
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est.quota) lines.push("مساحة التخزين المتاحة تقريباً: " + Math.round(est.quota / 1048576) + " MB");
      }
    } catch (e) { /* تجاهل */ }
    lines.push("التحكم في الهاتف عبر ASO: " +
      (androidBridge
        ? (state.phoneControl === "on" ? "مفعّل ويعمل" : state.phoneControl === "off" ? "جاهز للإعداد من زر التحكم" : "غير متاح في هذه النسخة")
        : "متاح داخل تطبيق ASO على أندرويد فقط"));
    return lines.join("\n");
  }

  async function send() {
    const text = el.input.value.trim();
    if (answerPhoneQuestion) {
      if (!text) return;
      stopSpeaking();
      showUserMessage(text);
      answerPhoneQuestion(text);
      return;
    }
    if (state.busy) {
      stopRequest();
      return;
    }
    if (!text && !state.attachment && !state.sharing) {
      updateSendAvailability();
      return;
    }

    stopSpeaking();

    if (text && /معلومات (جهازي|الهاتف)|مواصفات (جهازي|الهاتف)|device info/i.test(text)) {
      showUserMessage(text);
      showReply(await describeDeviceInfo());
      return;
    }

    /* التحليل قبل التنفيذ: تفكيك المقصد والاحتياجات والموافقات، وعرضه للمستخدم */
    const fromVoice = Boolean(state.voiceTurn);
    state.voiceTurn = false;
    let analysis = null;
    if (AsoEngine && typeof AsoEngine.analyzeCommand === "function") {
      try {
        analysis = AsoEngine.analyzeCommand(text, {
          source: fromVoice ? "voice" : "text",
          sharing: state.sharing,
          hasImage: Boolean(state.attachment)
        });
      } catch (e) { analysis = null; }
    }
    state.currentAnalysis = analysis;
    if (analysis) showAnalysis(analysis);

    const useMiniMax = plan.isPro();
    const attachedImage = state.attachment?.dataUrl || null;
    const screenImage = attachedImage ? null : captureFrame();
    const image = attachedImage || screenImage;
    const prompt = text || (attachedImage ? "حلّل هذه الصورة واذكر أهم التفاصيل فيها." : "ماذا ترى على شاشتي الآن؟ ساعدني فيما أمامي.");

    if (screenImage) markCurrentFrameAsBaseline();
    state.lastLiveTurnAt = Date.now();

    clearAttachment();
    showUserMessage(prompt, attachedImage || undefined);

    syncPhoneControl();
    /* تخطي جولة نموذج الهاتف كلها عندما يكون الأمر محادثة واثقة أو صياغة نص:
       سرعة أعلى، ولا لمس للهاتف في سؤال عادي. الخطوة البسيطة الواضحة والغامض
       المحتاج للشاشة ما زالا يمران بمسار الهاتف. */
    const phoneReady = state.phoneControl === "on" && state.phoneWanted && Boolean(text) && !attachedImage;
    const usePhone = phoneReady && (!analysis ||
      (!analysis.confidentChat &&
        (analysis.needsPhoneControl || analysis.simpleAction || analysis.ambiguous || analysis.screenHelp)));

    state.busy = true;
    state.abortReason = "";
    setSendBusy(true);
    setStatus(
      attachedImage
        ? "يفحص الصورة الحالية ويركّز على التفاصيل…"
        : image && state.sharing
          ? "يحلل البث المباشر لشاشتك…"
          : "يفكّر الآن…"
    );
    const typing = addTyping();
    state.controller = new AbortController();
    let timeoutId = 0;

    try {
      /* الموقع (بإذن مسبق فقط) لطلبات الخرائط/القريب، ويُحقن في سياق النموذج */
      if (analysis && analysis.needsLocation && !usePhone) {
        await resolveLocationFor(analysis);
      }
      if (usePhone) {
        const outcome = await runPhoneRequest(text, state.controller.signal, typing);
        if (outcome.status !== "chat") {
          typing.remove();
          if (outcome.status === "failed") pushError(outcome.message);
          else showReply(outcome.message, outcome.status === "stopped");
          return;
        }
        setStatus("يفكّر الآن…");
      }

      timeoutId = window.setTimeout(() => {
        state.abortReason = "timeout";
        state.controller?.abort();
      }, REQUEST_TIMEOUT_MS);

      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          model: image ? VISION_MODEL : (useMiniMax ? MINIMAX_MODEL : (analysis && analysis.fastChat ? FAST_MODEL : TEXT_MODEL)),
          messages: buildApiMessages(image),
          proCode: plan.proCode() || undefined,
          location: state.currentLocation || undefined,
          web: (analysis && analysis.needsWeb) || readWebSearchFlag() || undefined
        }),
        signal: state.controller.signal
      });

      let data = {};
      try {
        data = await response.json();
      } catch (jsonError) {
        if (response.ok) throw new Error("تعذر قراءة رد الخادم، حاول مرة أخرى.");
      }
      typing.remove();

      if (!response.ok || !data || data.ok === false) {
        if (data && (data.code === "PRO_CODE_REQUIRED" || data.code === "PRO_CODE_INVALID")) {
          plan.clearProCode();
          throw new Error((data.error || "كود اشتراك Aso Pro غير صالح.") + " افتح قائمة الخطة وأدخل كودًا صالحًا.");
        }
        throw new Error(describeHttpError(response.status, data));
      }

      const reply = (typeof data.reply === "string" ? data.reply : "").trim();
      if (!reply) throw new Error("لم يصل رد نصي من النموذج.");
      showReply(reply);
    } catch (error) {
      typing.remove();
      syncStreamVisibility();
      if (error && error.name === "AbortError") {
        if (state.abortReason === "timeout") {
          pushError("استغرق الطلب وقتًا أطول من المتوقع، حاول مرة أخرى.");
        } else {
          setStatus("تم إيقاف الطلب");
        }
      } else if (error && /Failed to fetch|NetworkError|Load failed/i.test(String(error.message || ""))) {
        pushError("تعذر الاتصال بالذكاء الاصطناعي، حاول مرة أخرى.");
      } else {
        pushError((error && error.message) || "تعذر الاتصال بالذكاء الاصطناعي، حاول مرة أخرى.");
      }
    } finally {
      window.clearTimeout(timeoutId);
      state.busy = false;
      state.controller = null;
      state.abortReason = "";
      state.lastLiveTurnAt = Date.now();
      setSendBusy(false);
      if (!state.listening) setStatus(pinnedLabel());
    }
  }

  /* ==========================================================
     التثبيت فوق كل التطبيقات (Document PiP / نافذة مستقلة)
  ========================================================== */
  async function pin() {
    if (!state.enabled) setEnabled(true);
    if (state.pinned && pipWindow) {
      try { pipWindow.close(); } catch (e) { /* تجاهل */ }
      return;
    }
    if ("documentPictureInPicture" in window && window.documentPictureInPicture) {
      try {
        const width = Math.max(360, Math.min(440, Math.round(window.screen.width * 0.3)));
        const height = Math.max(480, Math.min(700, Math.round(window.screen.height * 0.8)));
        pipWindow = await window.documentPictureInPicture.requestWindow({ width, height });
        adoptPipWindow(pipWindow);
        return;
      } catch (e) { /* انتقال تلقائي */ }
    }
    openPopupWindow();
  }

  function adoptPipWindow(pip) {
    const doc = pip.document;
    doc.documentElement.lang = "ar";
    doc.documentElement.dir = "rtl";
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme || "dark";
    doc.title = "المساعد العائم الذكي";

    Array.prototype.forEach.call(document.styleSheets, (sheet) => {
      try {
        if (sheet.href) {
          const link = doc.createElement("link");
          link.rel = "stylesheet";
          link.href = sheet.href;
          doc.head.appendChild(link);
        } else if (sheet.ownerNode && sheet.ownerNode.tagName === "STYLE") {
          const style = doc.createElement("style");
          style.textContent = Array.prototype.map.call(sheet.cssRules, (r) => r.cssText).join("\n");
          doc.head.appendChild(style);
        }
      } catch (e) { /* تجاهل */ }
    });

    doc.body.className = "tmd-pip-body";

    pipAura = document.createElement("div");
    pipAura.className = "tmd-edge-aura";
    pipAura.innerHTML = '<div class="tmd-edge-aura__bloom"></div><div class="tmd-edge-aura__rim"></div>';
    doc.body.appendChild(pipAura);

    const shell = doc.createElement("div");
    shell.className = "tmd-pip-shell";
    doc.body.appendChild(shell);

    shell.appendChild(win);
    win.classList.add("is-open", "is-pinned");
    state.open = true;
    state.pinned = true;

    fab.classList.add("is-pinned");
    fab.classList.remove("is-open-hidden");
    el.pinBtn.classList.add("is-active");
    el.pinBtn.innerHTML = ICONS.unpin + "<span>إلغاء</span>";
    setStatus("مثبّت فوق التطبيقات");
    triggerAuraBurst();
    flashFabTag();
    setTimeout(() => el.input.focus(), 140);

    doc.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        try { pip.close(); } catch (e) { /* تجاهل */ }
      }
    });

    pip.addEventListener("pagehide", () => unpin(), { once: true });
  }

  function unpin() {
    if (!state.pinned) return;
    state.pinned = false;
    pipWindow = null;
    pipAura = null;

    try {
      win.classList.remove("is-pinned");
      document.body.appendChild(win);
    } catch (e) { /* تجاهل */ }

    win.classList.remove("is-open");
    state.open = false;
    fab.classList.remove("is-pinned", "is-open-hidden");
    el.pinBtn.classList.remove("is-active");
    el.pinBtn.innerHTML = ICONS.pin + "<span>تثبيت</span>";
    setStatus(pinnedLabel());
    syncEdgeAura();

    if (pendingReopen) {
      pendingReopen = false;
      openWin();
    }
  }

  function openPopupWindow() {
    const w = Math.min(430, Math.round((window.screen && window.screen.availWidth || 440) * 0.92));
    const h = Math.min(700, Math.round((window.screen && window.screen.availHeight || 760) * 0.9));
    const opened = window.open(
      new URL("/assistant.html?popup=1", baseHref).href,
      "tmd-assistant",
      "popup=yes,width=" + w + ",height=" + h
    );
    if (opened) {
      closeWin();
    } else {
      pushError("تعذّر فتح النافذة العائمة. اسمح بالنوافذ المنبثقة أو ثبّت تطبيق الهاتف.");
    }
  }

  /* ============ السحب والإفلات للفقاعة ============ */
  function makeDraggable(handle, target, onEnd) {
    let startX = 0;
    let startY = 0;
    let baseLeft = 0;
    let baseTop = 0;
    let moved = false;
    let active = false;

    function down(event) {
      if (event.button != null && event.button !== 0) return;
      const point = event.touches ? event.touches[0] : event;
      const rect = target.getBoundingClientRect();
      active = true;
      moved = false;
      startX = point.clientX;
      startY = point.clientY;
      baseLeft = rect.left;
      baseTop = rect.top;
      target.style.top = rect.top + "px";
      target.style.left = rect.left + "px";
      target.style.right = "auto";
      target.style.bottom = "auto";
      target.style.insetInlineEnd = "auto";
      target.style.insetBlockEnd = "auto";
      target.style.marginTop = "0px";
      target.classList.remove("is-half");
      if (fabHalfTimer) { clearTimeout(fabHalfTimer); fabHalfTimer = null; }
      const doc = handle.ownerDocument || document;
      doc.addEventListener("pointermove", move);
      doc.addEventListener("pointerup", up);
      doc.addEventListener("pointercancel", up);
    }

    function move(event) {
      if (!active) return;
      const view = (target.ownerDocument && target.ownerDocument.defaultView) || window;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        moved = true;
        target.classList.add("is-dragging");
      }
      const rect = target.getBoundingClientRect();
      const left = Math.min(Math.max(6, baseLeft + dx), view.innerWidth - rect.width - 6);
      const top = Math.min(Math.max(6, baseTop + dy), view.innerHeight - rect.height - 6);
      target.style.left = left + "px";
      target.style.top = top + "px";
    }

    function up() {
      active = false;
      target.classList.remove("is-dragging");
      const doc = handle.ownerDocument || document;
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("pointerup", up);
      doc.removeEventListener("pointercancel", up);
      if (onEnd) onEnd(moved);
      savePrefs();
    }

    handle.addEventListener("pointerdown", down);
  }

  function snapFabToEdge() {
    const view = (fab.ownerDocument && fab.ownerDocument.defaultView) || window;
    const rect = fab.getBoundingClientRect();
    const middle = rect.left + rect.width / 2;
    const onRight = middle >= view.innerWidth / 2;
    const edge = onRight ? view.innerWidth - rect.width - 12 : 12;
    fab.classList.add("is-snapping");
    fab.classList.remove("is-half");
    fab.style.left = edge + "px";
    if (fabHalfTimer) { clearTimeout(fabHalfTimer); fabHalfTimer = null; }
    setTimeout(() => {
      fab.classList.remove("is-snapping");
      savePrefs();
      /* مستقر على الطرف الأيمن: ينكمش لنصفه بعد السكون ولا يحجب الشاشة،
         وأي لمسة/سحبة تعيده كاملًا (انظر is-half وبداية السحب). */
      if (onRight && !state.open) {
        fabHalfTimer = setTimeout(() => {
          fabHalfTimer = null;
          if (!state.open) fab.classList.add("is-half");
        }, 3500);
      }
    }, 270);
  }

  /* ============ فتح/إغلاق (إضاءة حدود الشاشة ← شريط الكتابة السفلي) ============ */
  function openWin() {
    if (!state.enabled) return;
    state.open = true;
    if (!state.pinned) {
      fab.classList.add("is-open-hidden");
      setNativeOverlayExpanded(true);
    }
    /* الخطوة 1: اشتعال الإضاءة الملونة حول حدود الشاشة بالكامل */
    triggerAuraBurst();

    /* الخطوة 2: صعود شريط الكتابة السفلي فوق الخلفية الشفافة */
    win.classList.add("is-open");
    win.setAttribute("aria-hidden", "false");
    fab.setAttribute("aria-label", "إغلاق شريط المساعد الذكي");
    syncPhoneControl();
    syncStreamVisibility();
    updateSendAvailability();
    scheduleAndroidDockSync();

    if (openFocusTimer) clearTimeout(openFocusTimer);
    openFocusTimer = setTimeout(() => {
      openFocusTimer = null;
      scheduleAndroidDockSync();
      try { el.input.focus(); } catch (e) { /* تجاهل */ }
    }, 150);
    scrollDown();
  }

  function closeWin() {
    state.open = false;
    state.bursting = false;
    clearWakeArm();
    if (openFocusTimer) {
      clearTimeout(openFocusTimer);
      openFocusTimer = null;
    }
    if (burstTimer) {
      clearTimeout(burstTimer);
      burstTimer = null;
    }
    win.classList.remove("is-open");
    win.setAttribute("aria-hidden", "true");
    fab.classList.remove("is-open-hidden");
    fab.setAttribute("aria-label", "اضغط لتشغيل الفقاعة الذكية");
    if (!state.pinned) setNativeOverlayExpanded(false);
    syncEdgeAura();
    stopSpeaking();
    if (state.listening && recognition) {
      try { recognition.stop(); } catch (e) { /* تجاهل */ }
    }
  }

  function toggleWin() {
    if (!state.enabled) return;
    if (state.pinned) {
      flashFabTag();
      setStatus("مثبّت فوق التطبيقات — أوقف التثبيت من زر الدبوس");
      return;
    }
    if (state.open) closeWin();
    else openWin();
  }

  function reducedMotionQuery() {
    return typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* حركة إطلاق الفقاعة: تدور وتهبط لآخر الشاشة بينما تُفتح الدردشة */
  function fabLaunchToggle() {
    if (!state.open && !state.pinned && !reducedMotionQuery()) {
      fab.classList.remove("is-launching");
      void fab.offsetWidth;
      fab.classList.add("is-launching");
      window.setTimeout(() => fab.classList.remove("is-launching"), 700);
    }
    toggleWin();
  }

  function autoGrow() {
    el.input.style.height = "auto";
    el.input.style.height = Math.min(el.input.scrollHeight || 40, 96) + "px";
    scheduleAndroidDockSync();
  }

  /* ============ ربط أحداث الواجهة ============ */
  if (isAndroidApp) {
    let nativeDrag = null;
    fab.addEventListener("pointerdown", (event) => {
      nativeDrag = { x: event.screenX, y: event.screenY, moved: false };
      try { fab.setPointerCapture(event.pointerId); } catch (e) { /* اختياري */ }
    });
    fab.addEventListener("pointermove", (event) => {
      if (!nativeDrag) return;
      const dx = event.screenX - nativeDrag.x;
      const dy = event.screenY - nativeDrag.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) nativeDrag.moved = true;
      if (nativeDrag.moved && androidBridge && typeof androidBridge.moveBubbleBy === "function") {
        try { androidBridge.moveBubbleBy(dx, dy); } catch (e) { /* تجاهل */ }
      }
      nativeDrag.x = event.screenX;
      nativeDrag.y = event.screenY;
    });
    const endNativeDrag = () => {
      if (!nativeDrag) return;
      const moved = nativeDrag.moved;
      nativeDrag = null;
      if (moved) {
        if (androidBridge && typeof androidBridge.snapBubbleToEdge === "function") {
          try { androidBridge.snapBubbleToEdge(); } catch (e) { /* تجاهل */ }
        }
      } else {
        fabLaunchToggle();
      }
    };
    fab.addEventListener("pointerup", endNativeDrag);
    fab.addEventListener("pointercancel", () => { nativeDrag = null; });
  } else {
    makeDraggable(fab, fab, (moved) => {
      if (moved) snapFabToEdge();
      else fabLaunchToggle();
    });
  }

  const returnToBubble = () => {
    if (state.pinned) {
      try { if (pipWindow) pipWindow.close(); } catch (e) { /* تجاهل */ }
      return;
    }
    closeWin();
  };

  el.close.addEventListener("click", returnToBubble);
  el.orbBtn.addEventListener("click", returnToBubble);

  el.pinBtn.addEventListener("click", () => {
    if (state.pinned) {
      pendingReopen = true;
      try { if (pipWindow) pipWindow.close(); } catch (e) { unpin(); }
    } else {
      pin();
    }
  });

  el.collapse.addEventListener("click", () => {
    state.streamMinimized = !state.streamMinimized;
    syncStreamVisibility();
  });

  el.clear.addEventListener("click", () => {
    stopSpeaking();
    state.messages = [];
    state.streamMinimized = false;
    saveChat();
    renderAll();
    setStatus("تم مسح المحادثة");
  });

  el.planBtn.addEventListener("click", () => togglePlanSheet());
  el.planClose.addEventListener("click", () => togglePlanSheet(false));
  el.planPro.addEventListener("click", () => {
    const code = el.planCodeInput ? String(el.planCodeInput.value || "").trim() : "";
    state.streamMinimized = false;
    if (!code) {
      setStatus("أدخل كود الاشتراك أولًا");
      state.messages.push({
        role: "assistant",
        content: "أدخل كود اشتراك Aso Pro في الحقل أعلاه ثم اضغط «تفعيل كود الاشتراك». يتم التحقق من الكود على الخادم مع أول طلب إلى MiniMax M3."
      });
      renderAll();
      if (el.planCodeInput) el.planCodeInput.focus();
      return;
    }
    plan.setProCode(code);
    setStatus("Aso Max Pro مفعّلة — MiniMax جاهز");
    state.messages.push({
      role: "assistant",
      content: "تم حفظ كود الاشتراك وتفعيل Aso Max Pro محليًا. سيتم التحقق من الكود على الخادم مع أول طلب إلى MiniMax M3 — إذا كان الكود غير صالح سيعيد الخادم رسالة واضحة."
    });
    renderAll();
  });
  el.planFree.addEventListener("click", () => {
    plan.setPro(false);
    togglePlanSheet(false);
    setStatus("تم الرجوع إلى الباقة المجانية");
  });

  el.send.addEventListener("click", send);
  el.input.addEventListener("input", () => { autoGrow(); updateSendAvailability(); });
  el.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  });

  el.phoneBtn.addEventListener("click", togglePhoneControl);
  el.taskStop.addEventListener("click", stopRequest);
  el.taskYes.addEventListener("click", () => { if (answerPhoneConfirm) answerPhoneConfirm(true); });
  el.taskNo.addEventListener("click", () => { if (answerPhoneConfirm) answerPhoneConfirm(false); });

  el.imageBtn.addEventListener("click", pickImage);
  el.imageInput.addEventListener("change", () => handleImageFile(el.imageInput.files?.[0]));
  el.removeAttachment.addEventListener("click", clearAttachment);

  /* أحداث البث المباشر للشاشة */
  el.shareBtn.addEventListener("click", toggleShare);
  el.stopLiveBtn.addEventListener("click", () => stopShare());
  el.autoWatchBtn.addEventListener("click", () => {
    state.liveAutoWatch = !state.liveAutoWatch;
    el.autoWatchBtn.classList.toggle("is-active", state.liveAutoWatch);
    el.autoWatchBtn.textContent = state.liveAutoWatch ? "متابعة حية" : "متابعة متوقفة";
    savePrefs();
  });
  el.snapNowBtn.addEventListener("click", () => {
    if (!state.sharing) return;
    sendLiveObservation("حلّل ما يظهر على شاشتي في هذه اللحظة بدقة وإيجاز.");
  });

  el.micBtn.addEventListener("click", toggleMic);
  el.wakeBtn?.addEventListener("click", () => setWake(!state.wake));
  el.speakBtn.addEventListener("click", () => {
    state.speak = !state.speak;
    el.speakBtn.classList.toggle("is-active", state.speak);
    const s = el.speakBtn.querySelector("span");
    if (s) s.textContent = state.speak ? "النطق" : "صامت";
    if (!state.speak) stopSpeaking();
    savePrefs();
  });

  /* الموقع اختياري وبإذن صريح: على أندرويد يمر عبر نافذة إذن النظام أولًا،
     وعلى الويب عبر مطالبة المتصفح. بلا إذن لا يُطلب الموقع أبدًا. */
  if (el.locationBtn) {
    el.locationBtn.addEventListener("click", () => {
      if (state.locationWanted) {
        state.locationWanted = false;
        state.currentLocation = null;
        state.currentLocationAt = 0;
        updateLocationButton();
        savePrefs();
        setStatus("الموقع متوقف، لن أطلب موقعك.");
        return;
      }
      if (androidBridge && typeof androidBridge.requestLocationPermission === "function") {
        setStatus("اسمح بإذن الموقع إن أردت استخدام خرائط Google مع موقعك…");
        try { androidBridge.requestLocationPermission(); } catch (e) {
          state.locationWanted = true;
          updateLocationButton();
          savePrefs();
          resolveLocationFor({ needsLocation: true });
        }
        return;
      }
      state.locationWanted = true;
      updateLocationButton();
      savePrefs();
      setStatus("أحصل على موقعك بإذنك لطلبات الخرائط فقط…");
      resolveLocationFor({ needsLocation: true });
    });
  }

  CHIPS.forEach((label) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "tmd-chip";
    chip.textContent = label;
    chip.addEventListener("click", () => {
      el.input.value = label;
      autoGrow();
      send();
    });
    el.chips.appendChild(chip);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.open && !state.pinned) closeWin();
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      toggleWin();
    }
  });

  window.addEventListener("beforeunload", () => {
    stopShare();
    stopSpeaking();
  });

  /* ============ الاستعادة ============ */
  (function restore() {
    const prefs = store.read(STORE_KEY, {});
    state.speak = prefs.speak !== false;
    state.liveAutoWatch = prefs.liveAutoWatch !== false;
    state.phoneWanted = prefs.phoneWanted !== false;
    state.locationWanted = prefs.locationWanted === true;
    /* The native engine may reopen the microphone by itself after a restart;
       the browser requires a tap, so the web ear always waits for the switch. */
    const nativeWake = wakeNativeBridge();
    const canResumeWake = prefs.wake === true && nativeWake && wakeAvailable()
      && typeof nativeWake.canListenForWake === "function" && nativeWake.canListenForWake();
    if (canResumeWake) {
      // The permission and the recognizer are already there: resume silently.
      // Otherwise the switch waits for a tap, so no permission screen jumps up
      // by itself when the app restarts.
      setWake(true, { silent: true });
    } else {
      paintWake();
    }
    updateLocationButton();
    el.speakBtn.classList.toggle("is-active", state.speak);
    const speakSpan = el.speakBtn.querySelector("span");
    if (speakSpan) speakSpan.textContent = state.speak ? "النطق" : "صامت";
    el.autoWatchBtn.classList.toggle("is-active", state.liveAutoWatch);
    updatePlanUI();

    if (!isAndroidApp && prefs.fab && prefs.fab.top && prefs.vh) {
      const relTop = parseFloat(prefs.fab.top) / prefs.vh;
      const relLeft = parseFloat(prefs.fab.left) / prefs.vw;
      if (Number.isFinite(relTop) && Number.isFinite(relLeft)) {
        const size = (fab.getBoundingClientRect && fab.getBoundingClientRect().width) || 56;
        const top = Math.min(Math.max(8, relTop * window.innerHeight), window.innerHeight - size - 8);
        const left = Math.min(Math.max(8, relLeft * window.innerWidth), window.innerWidth - size - 8);
        fab.style.top = top + "px";
        fab.style.left = left + "px";
        fab.style.insetInlineEnd = "auto";
        fab.style.insetBlockEnd = "auto";
      }
    }

    const saved = store.read(CHAT_KEY, []);
    if (Array.isArray(saved)) {
      state.messages = saved
        .filter((m) => m && typeof m.content === "string")
        .map((m) => ({
          role: m.role === "user" || m.role === "assistant" || m.role === "error" ? m.role : "assistant",
          content: m.content
        }));
    }
    renderAll();
    updateSendAvailability();
    applyEnabledState();
  })();

  if (ttsSupported && typeof window.speechSynthesis.getVoices === "function") {
    window.speechSynthesis.getVoices();
  }

  const isMiniApp = document.body.classList.contains("tmd-assistant-page");
  const isPopup = searchParams.get("popup") === "1";
  const isStandalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
  if (isStandalone || isAndroidApp || isPopup) {
    el.pinBtn.style.display = "none";
  }

  /* في نافذة منبثقة يفتح الشريط والإضاءة مباشرة؛ أما في Android وفي صفحة عرض الهاتف فيبدأ كفقاعة عائمة حتى يجرّب المستخدم الضغط عليها بنفسه */
  if (isPopup && !isAndroidApp && state.enabled) {
    openWin();
  } else if (isAndroidApp) {
    setNativeOverlayExpanded(false);
    syncEdgeAura();
  }

  /* ============ واجهة برمجية عامة ============ */
  window.__tmdFloatingAssistant = {
    open: openWin,
    close: closeWin,
    toggle: toggleWin,
    pin,
    unpin,
    ask(text) {
      if (!state.enabled) setEnabled(true);
      openWin();
      el.input.value = String(text || "");
      autoGrow();
      return send();
    },
    /* أمر صوتي مفرَّغ: يمر بنفس مسار الكتابة ثم يُنطق الرد */
    sendVoiceText(text) {
      if (!state.enabled) setEnabled(true);
      openWin();
      el.input.value = String(text || "").trim();
      autoGrow();
      updateSendAvailability();
      state.voiceTurn = true;
      return send();
    },
    setLocationWanted(value) {
      state.locationWanted = Boolean(value);
      if (!state.locationWanted) { state.currentLocation = null; state.currentLocationAt = 0; }
      updateLocationButton();
      savePrefs();
    },
    shareScreen: toggleShare,
    startLiveBroadcast() {
      if (!state.sharing) return toggleShare();
    },
    stopLiveBroadcast: () => stopShare(),
    isLiveBroadcast() { return state.sharing; },
    stopShare,
    setEnabled,
    isEnabled() { return state.enabled; },
    setPaidPlan(active) {
      plan.setPro(Boolean(active));
      if (active) setStatus("Aso Max Pro مفعّلة — MiniMax جاهز");
    },
    isProPlan() { return plan.isPro(); },
    speak,
    stopSpeaking,
    setWake,
    isWake() { return state.wake; },
    wakeLanguage() { return wakeLang; },
    wakeAvailable,
    handleWakeText,
    state,
    _test: {
      auraLogoSVG,
      asoLogoSVG,
      analyzeCommand: (text, opts) => (AsoEngine ? AsoEngine.analyzeCommand(text, opts) : null),
      showAnalysis,
      hideAnalysis,
      signatureFromRGBA,
      signatureDiffPercent,
      setWake,
      paintWake,
      currentAuraMode,
      syncEdgeAura,
      destroy() {
        stopShare();
        try { setWake(false, { silent: true }); } catch (e) { /* تجاهل */ }
        closeWin();
        if (channel) {
          try { channel.close(); } catch (e) { /* تجاهل */ }
        }
      }
    }
  };
})();
