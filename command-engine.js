"use strict";

/* ===========================================================================
   ASO (آسو الأذرع الأخطبوطية) — محرك تحليل الأوامر (Command Engine)

   منطق نقي بلا واجهة وبلا شبكة: يُحلَّل كل أمر المستخدم قبل أي تنفيذ.
   - يفسّر الأمر بالمقصد لا بالحرف (اكتب رسالة = صِغ رسالة كاملة بنفسك).
   - يقرر: هل يحتاج الهاتف؟ الشاشة؟ الموقع؟ بحثًا؟ موافقة صريحة قبل الإرسال؟
   - يبني روابط Google خارجية حقيقية (خرائط/بحث) من النص نفسه.
   - يكشف الخطوات البسيطة الواضحة (فتح تطبيق، رجوع، رئيسية) لتنفيذها
     مباشرة بلا جولة نموذج — أسرع، ولا فشل JSON من أداة تنتظر ردًا.
   يعمل في المتصفح (window.AsoCommandEngine) وفي Node (module.exports).
   =========================================================================== */
(function () {
  /* تطبيع عربي/إنجليزي للمطابقة: بلا تشكيل ولا تطويل، ة→ه، ى→ي، إلخ */
  function normalize(value) {
    return String(value == null ? "" : value)
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0640]/g, "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/\s+/g, " ")
      .trim();
  }

  const KNOWN_APPS = [
    { names: ["واتساب", "whatsapp"], app: "WhatsApp", pkg: "com.whatsapp" },
    { names: ["تيليجرام", "telegram"], app: "Telegram", pkg: "org.telegram.messenger" },
    { names: ["فيسبوك", "facebook"], app: "Facebook", pkg: "com.facebook.katana" },
    { names: ["انستجرام", "instagram"], app: "Instagram", pkg: "com.instagram.android" },
    { names: ["يوتيوب", "youtube"], app: "YouTube", pkg: "com.google.android.youtube" },
    { names: ["خرائط جوجل", "جوجل ماب", "google maps", "خرائط", "الخريطة"], app: "Google Maps", pkg: "com.google.android.apps.maps" },
    { names: ["جوجل كروم", "كروم", "chrome"], app: "Chrome", pkg: "com.android.chrome" },
    { names: ["جوجل", "google"], app: "Google", pkg: "com.google.android.googlequicksearchbox" },
    { names: ["جيميل", "gmail", "البريد الالكتروني", "البريد"], app: "Gmail", pkg: "com.google.android.gm" },
    { names: ["الاعدادات", "setting", "settings"], app: "Settings", pkg: "com.android.settings" },
    { names: ["الكاميره", "camera"], app: "Camera", pkg: "com.android.camera2" },
    { names: ["المعرض", "الصور", "gallery", "photos"], app: "Gallery", pkg: "com.google.android.apps.photos" },
    { names: ["الملاحظات", "notes"], app: "Notes", pkg: "com.google.android.apps.keep" },
    { names: ["التقويم", "calendar"], app: "Calendar", pkg: "com.google.android.calendar" },
    { names: ["الساعه", "clock"], app: "Clock", pkg: "com.google.android.deskclock" },
    { names: ["المتصفح", "browser"], app: "Chrome", pkg: "com.android.chrome" },
    { names: ["الملفات", "files"], app: "Files", pkg: "com.google.android.documentsui" },
    { names: ["سبوتيفاي", "spotify"], app: "Spotify", pkg: "com.spotify.music" },
    { names: ["تيك توك", "tiktok"], app: "TikTok", pkg: "com.zhiliaoapp.musically" },
    { names: ["سناب شات", "snapchat"], app: "Snapchat", pkg: "com.snapchat.android" },
    { names: ["لينكد ان", "linkedin"], app: "LinkedIn", pkg: "com.linkedin.android" }
  ];

  function findKnownApps(normalized) {
    const found = [];
    for (const entry of KNOWN_APPS) {
      let best = "";
      for (const name of entry.names) {
        const n = normalize(name);
        if (n && normalized.indexOf(n) >= 0 && n.length > best.length) best = n;
      }
      if (best && !found.some((f) => f.pkg === entry.pkg)) found.push({ ...entry, _matched: best });
    }
    /* «خرائط جوجل» يجب ألا تُحسب تطبيقين (خرائط + جوجل): الأطول يبقى */
    return found
      .filter((f) => !found.some((g) => g !== f && g._matched.length > f._matched.length && g._matched.indexOf(f._matched) >= 0))
      .map(({ _matched, ...entry }) => entry);
  }

  function hasAny(normalized, patterns) {
    return patterns.some((p) => normalized.indexOf(normalize(p)) >= 0);
  }

  /* روابط Google الخارجية الحقيقية — HTTPS فقط، وتُبنى من نص المستخدم */
  function mapsSearchUrl(query, location) {
    const q = String(query || "").trim();
    if (!q && !location) return "";
    let url = "https://www.google.com/maps/search/?api=1";
    if (location && Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lng))) {
      url += "&query=" + encodeURIComponent(q) + "&center=" + encodeURIComponent(location.lat + "," + location.lng);
    } else {
      url += "&query=" + encodeURIComponent(q);
    }
    return url;
  }
  function mapsDirectionsUrl(destination, location) {
    const d = String(destination || "").trim();
    if (!d) return "";
    let url = "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(d);
    if (location && Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lng))) {
      url += "&origin=" + encodeURIComponent(location.lat + "," + location.lng);
    }
    return url;
  }
  function googleSearchUrl(query) {
    const q = String(query || "").trim();
    return q ? "https://www.google.com/search?q=" + encodeURIComponent(q) : "";
  }

  function buildGoogleLinks({ query = "", destination = "", location = null, wantDirections = false } = {}) {
    const links = [];
    const q = String(query || destination || "").trim();
    if (q) {
      links.push({ label: "خرائط Google", url: mapsSearchUrl(q, location) });
      links.push({ label: "بحث Google", url: googleSearchUrl(q) });
    } else if (location) {
      links.push({ label: "موقعي على خرائط Google", url: mapsSearchUrl("", location) });
    }
    if (wantDirections && destination) {
      links.unshift({ label: "الاتجاهات في خرائط Google", url: mapsDirectionsUrl(destination, location) });
    }
    return links.filter((l) => l.url);
  }

  /* استخراج آمن بلا ادعاءات: المستلم/الوجهة من صيغ عربية شائعة، وإلا null */
  function extractAfterTo(original) {
    const text = String(original || "").trim();
    const m =
      text.match(/(?:إلى|الى|لِ)([^,.،؛?\n]{2,48})$/u) ||
      text.match(/(?:إلى|الى)\s+([^\s,.،؛?]{2,40})/u) ||
      text.match(/لـ?([\u0600-\u06FFA-Za-z]{2,30})\s+(?:إن|اني|أني|بأن|في|على|بخصوص)/u) ||
      text.match(/(?:^|\s)لـ?([\u0600-\u06FF]{2,30})(?:\s+(?:عشان|لأن|لان|بخصوص|إن|اني|أني)|\s*[.،,؟?]?\s*$)/u);
    if (!m) return null;
    const value = m[1].trim().replace(/^(?:شخص|صاحبي)\s+/, "");
    return value && value.length >= 2 ? value.slice(0, 48) : null;
  }

  const CONFIRM_PATTERNS = [
    "ابعت", "بعت", "ارسل", "أرسل", "انشر", "شارك", "احذف", "امسح", "ادفع", "اشتر", "احجز", "اتصل", "حول فلوس", "حوّل",
    "ثبت", "سجل خروج", "اعاده ضبط", "غير كلمه السر", "غيّر كلمة",
    "send", "post", "share", "delete", "pay", "buy", "order", "call ", "dial", "transfer", "install", "uninstall", "reset password"
  ];

  function analyzeCommand(rawText, opts = {}) {
    const original = String(rawText || "").trim();
    const n = normalize(original);
    const source = opts.source === "voice" ? "voice" : "text";
    const apps = findKnownApps(n);
    const targetApp = apps[0] || null;

    const isQuestion = /[?؟]\s*$/.test(original) || hasAny(n, [
      "ما هو", "ما هي", "ماذا", "من هو", "من هي", "اين", "أين", "كيف", "ليه", "لماذا", "هل ", "عايز اعرف", "عاوز اعرف",
      "what is", "where is", "how to", "who is", "why "
    ]) || n.startsWith("ما ") || n.startsWith("ايه ") || n.startsWith("إيه");

    const isWrite = hasAny(n, [
      "اكتب رساله", "اكتب لي رساله", "اكتب مسج", "اكتب ايميل", "اكتب بريد", "اكتب رد", "صيغ رساله", "صيغ لي",
      "جهز رساله", "جهز لي رساله", "حضر رساله", "اكتب تعليق", "اكتب نص",
      "write a message", "write an email", "write a reply", "draft a", "compose a message", "compose an email"
    ]) || /(اكتب|صيغ|جهز|حضر|عمل|اعمل)[^.!?\n]{0,30}(رساله|مسج|ايميل|بريد)/.test(n);

    const sendVerb = hasAny(n, ["ابعت", "بعت", "ارسل", "أرسل", "ابعته", "ارسله", "ودي ", "برسل", "send ", "send a", "message him", "message her"]);
    const openVerb = hasAny(n, ["افتح", "شغل", "شغّل", "دشّن", "open ", "launch ", "start "]);
    const phoneVerb = openVerb || sendVerb || hasAny(n, [
      "اضغط", "اكتب في", "اكتب على", "اتصل ب", "احذف", "امسح", "انشر", "شارك في", "ادفع", "احجز", "سجل في",
      "غير ", "فعل ", "عطل ", "شوف المحادثه", "رد على", "tap ", "type in", "call ", "delete "
    ]);

    const wantsSplit = hasAny(n, ["شاشه مقسومه", "شاشتين", "تقسيم الشاشه", "split screen", "split-screen", "جنب بعض"]);
    const wantsMulti = wantsSplit || (apps.length >= 2 && hasAny(n, [" و ", "مع ", "في نفس الوقت", "at the same time", " جنب "]));

    const screenHelp = hasAny(n, [
      "ماذا على شاشتي", "ايه على شاشتي", "اللي قدامي", "ما امامي", "على شاشتي", "الخطوه التاليه", "الخطوة التالية",
      "ساعدني في اللي", "شوف شاشتي", "حلّل الشاشه", "حلل الشاشه", "what is on my screen", "help me with this screen", "next step"
    ]);

    const wantsLocation =
      hasAny(n, ["اين انا", "أين انا", "انا فين", "انا وين", "موقعي", "مكاني", "وين انا", "where am i", "my location", "where i am"]) ||
      hasAny(n, ["اقرب", "أقرب", "قريب مني", "قريبه مني", "قرب مني", "nearest", "near me", "حوالي مني", "مطاعم قريبه", "اماكن قريبه"]) ||
      (hasAny(n, ["اتجاهات", "الاتجاه", "طريق الى", "طريق إلى", "directions to", "how to get to"]) && !isWrite);

    const wantsGoogleSearch = hasAny(n, ["ابحث في جوجل عن", "دور في جوجل على", "search google for", "google search for"]);
    const wantsWeb = wantsGoogleSearch || hasAny(n, [
      "اخر الاخبار", "أخبار اليوم", "سعر ", "الطقس اليوم", "ابحث في الانترنت عن", "ابحث عن في الانترنت"
    ]);

    const destination = wantsLocation ? (extractAfterTo(original) || null) : null;
    const recipient = (isWrite || sendVerb) ? extractAfterTo(original) : null;

    /* الصياغة الواسعة: «اكتب رسالة» بلا تفاصيل = يكتبها آسو كاملة بنفسه */
    const needsDraft = isWrite;
    const needsPhoneControl =
      !screenHelp &&
      ((phoneVerb && !isWrite) ||
        (isWrite && sendVerb) ||
        (isWrite && Boolean(targetApp) && Boolean(recipient)) ||
        wantsMulti ||
        wantsSplit);

    let intent = "chat";
    if (screenHelp) intent = "screen_help";
    else if (wantsSplit || wantsMulti) intent = "multitask";
    else if (isWrite && needsPhoneControl) intent = "write_and_send";
    else if (isWrite) intent = "write";
    else if (needsPhoneControl) intent = "phone_control";
    else if (wantsLocation) intent = "location";
    else if (wantsGoogleSearch) intent = "google_search";
    else if (isQuestion) intent = "question";
    else if (openVerb && targetApp) intent = "phone_control";

    const requiresConfirmation = CONFIRM_PATTERNS.some((p) => n.indexOf(normalize(p)) >= 0) ||
      (isWrite && sendVerb) || intent === "write_and_send";

    /* خطوة واحدة بسيطة وواضحة لا تحتاج نموذجًا: سرعة + لا فشل أداة */
    let simpleAction = null;
    const shortText = n.length <= 64;
    if (!needsDraft && !wantsMulti && !screenHelp && shortText) {
      if (hasAny(n, ["الاشعارات", "notifications", "لوحه الاشعارات"]) && n.length <= 40) {
        simpleAction = { action: "notifications" };
      } else if (hasAny(n, ["التطبيقات المفتوحه", "التطبيقات الاخيره", "recents", "recent apps"]) && n.length <= 48) {
        simpleAction = { action: "recents" };
      } else if ((n === "ارجع" || n === "رجوع" || n === "ارجع خطوه" || n === "رجوع خطوه" || n === "back" || n.startsWith("ارجع ")) && !targetApp && !sendVerb) {
        simpleAction = { action: "back" };
      } else if ((hasAny(n, ["الشاشه الرئيسيه", "الشاشة الرئيسية", "الصفحة الرئيسية", "home screen"]) || n === "الرئيسيه" || n === "home") && !targetApp) {
        simpleAction = { action: "home" };
      } else if (openVerb && targetApp && !sendVerb && !hasAny(n, ["وابعت", "وبعدين", "ثم ", "button", "اضغط"])) {
        simpleAction = { action: "open_app", app: targetApp.app, package: targetApp.pkg };
      }
    }

    const queryForLinks = destination || (wantsGoogleSearch ? original.replace(/^.*?(?:عن|for)\s+/i, "").trim() : "");
    const googleLinks = wantsLocation
      ? buildGoogleLinks({ query: queryForLinks, destination: destination || "", wantDirections: Boolean(destination) })
      : wantsGoogleSearch && queryForLinks
        ? [{ label: "بحث Google", url: googleSearchUrl(queryForLinks) }]
        : [];

    const steps = [];
    if (source === "voice") steps.push("سماع الصوت وتفريغه نصيًا");
    steps.push("تحليل الأمر قبل التنفيذ: " + intentLabel(intent));
    if (needsDraft) steps.push("صياغة نص كامل مناسب للمقصد (لا أسئلة فارغة)");
    if (wantsSplit) {
      steps.push("فتح التطبيق الأول", "فتح قائمة التطبيقات الأخيرة واختيار تقسيم الشاشة إن ظهر", "فتح التطبيق الثاني بجانبه");
      steps.push("تأكيد ظهور التطبيقين معًا على الشاشة قبل إعلان النجاح");
    } else if (wantsMulti && apps.length >= 2) {
      steps.push("فتح " + apps[0].app + " ثم " + apps[1].app + " تباعًا مع بقائهما مفتوحين");
    } else if (simpleAction && simpleAction.action === "open_app") {
      steps.push("فتح " + simpleAction.app + " مباشرة");
    } else if (needsPhoneControl) {
      steps.push("قراءة الشاشة الحالية واختيار الخطوة التالية الواحدة بأمان");
    }
    if (requiresConfirmation) steps.push("طلب موافقة صريحة من المستخدم قبل أي إرسال أو مشاركة أو إجراء لا رجعة فيه");
    if (wantsLocation) steps.push("استخدام الموقع فقط بعد تفعيل المستخدم لزر الموقع، ثم بناء روابط خرائط Google");
    if (googleLinks.length) steps.push("إرفاق روابط Google خارجية حقيقية قابلة للنقر");

    const breakdownLines = [
      "الهدف المفهوم: " + goalLabel(intent, { targetApp, recipient, destination }),
      "نوع الأمر: " + intentLabel(intent) + (source === "voice" ? " (من صوت المستخدم)" : ""),
      needsDraft
        ? "الصياغة: سأكتب نصًا كاملًا جاهزًا بالمقصد نفسه، ولن أترك فراغات للمستخدم."
        : "التنفيذ: " + (needsPhoneControl ? "يحتاج التحكم في الهاتف خطوة بخطوة." : screenHelp ? "يعتمد على ما يظهر على الشاشة الآن." : "محادثة/إجابة مباشرة، بلا لمس الهاتف."),
      requiresConfirmation
        ? "الموافقة: أي إرسال أو مشاركة أو حذف أو دفع أو اتصال لن يتم إلا بعد موافقة صريحة تعرض النص والمستلم."
        : "الموافقة: لا إجراء لا رجعة فيه في هذا الأمر؛ ومع ذلك أي خطوة إرسال تظهر لاحقًا ستتوقف للموافقة.",
      (wantsLocation ? "الموقع والروابط: " + (googleLinks.length ? googleLinks.map((l) => l.label).join(" + ") : "روابط خرائط عند توفر الوجهة/الموقع.") : "لا حاجة للموقع في هذا الأمر."),
      "المصلحة الأفضل للمستخدم: أسرع طريق آمن يحقق المقصد كاملًا، مع إيقاف أي خطوة خطرة للإذن."
    ];

    return {
      intent,
      goal: goalLabel(intent, { targetApp, recipient, destination }),
      source,
      original,
      needsPhoneControl: Boolean(needsPhoneControl),
      needsChat: !needsPhoneControl,
      needsVision: Boolean(screenHelp || opts.sharing || opts.hasImage),
      screenHelp: Boolean(screenHelp),
      needsWeb: Boolean(wantsWeb),
      needsLocation: Boolean(wantsLocation),
      needsDraft: Boolean(needsDraft),
      requiresConfirmation: Boolean(requiresConfirmation),
      confirmationReason: requiresConfirmation ? "إرسال/مشاركة/إجراء لا رجعة فيه يحتاج موافقة صريحة مسبقة" : "",
      multitask: Boolean(wantsMulti || wantsSplit),
      splitScreen: Boolean(wantsSplit),
      targetApp: targetApp ? targetApp.app : "",
      targetPackage: targetApp ? targetApp.pkg : "",
      recipient: recipient || "",
      destination: destination || "",
      query: queryForLinks,
      simpleAction,
      fastChat: intent === "chat" || intent === "question" ? n.length <= 180 && !needsDraft : false,
      isQuestion: Boolean(isQuestion),
      /* واثق أنها محادثة: سؤال صريح أو صياغة أو بحث أو موقع بلا تحكم هاتف.
         الأمر الغامض («دوّر على حاجة») ليس واثقًا، فيبقى للنموذج يقرأ الشاشة. */
      confidentChat: Boolean(intent === "question" || intent === "write" || intent === "google_search" || (intent === "location" && !needsPhoneControl)),
      ambiguous: Boolean(screenHelp),
      googleLinks,
      steps,
      breakdownLines
    };
  }

  function intentLabel(intent) {
    const map = {
      chat: "محادثة مباشرة",
      question: "سؤال يحتاج إجابة",
      write: "كتابة نص كامل",
      write_and_send: "كتابة ثم إرسال بعد الموافقة",
      phone_control: "تحكم في الهاتف",
      screen_help: "مساعدة على ما يظهر في الشاشة",
      location: "موقع وخرائط Google",
      google_search: "بحث Google خارجي",
      multitask: "تشغيل أكثر من تطبيق / تقسيم الشاشة"
    };
    return map[intent] || intent;
  }

  function goalLabel(intent, { targetApp, recipient, destination } = {}) {
    if (intent === "location") return destination ? "الوصول إلى " + destination + " عبر خرائط Google" : "معرفة الموقع الحالي وروابطه";
    if (intent === "write_and_send") return "صياغة رسالة كاملة وإرسالها" + (recipient ? " إلى " + recipient : "") + " بعد الموافقة";
    if (intent === "write") return "صياغة رسالة/نص كامل جاهز للاستخدام";
    if (intent === "multitask") return "تشغيل أكثر من تطبيق معًا (تقسيم شاشة عند الإمكان)";
    if (intent === "screen_help") return "المساعدة بناء على الشاشة الحالية";
    if (intent === "phone_control") return "تنفيذ الإجراء على الهاتف" + (targetApp ? " في " + targetApp.app : "");
    if (intent === "google_search") return "البحث في Google وإحضار رابط حقيقي";
    return "إجابة مباشرة وسريعة على الطلب";
  }

  function describeAnalysis(analysis) {
    if (!analysis) return "";
    return (analysis.breakdownLines || []).join("\n");
  }

  /* سياق يُحقن للنموذج: التحليل + قاعدة الصياغة الواسعة + روابط حقيقية */
  function contextForModel(analysis, location) {
    if (!analysis) return "";
    const parts = [
      "تحليل الأمر قبل التنفيذ (محرك Aso المحلي):\n" + describeAnalysis(analysis)
    ];
    if (analysis.needsDraft) {
      parts.push("قاعدة الصياغة الواسعة: إذا طلب المستخدم «اكتب رسالة/ايميل/رد» دون نص كامل، صِغْ أنت النص الكامل بنفسك إبداعيًا ومناسبًا للمقصد والمستلم والسياق. لا ترد بأسئلة تطلب منه ملء الفراغات، ولا تكتفِ بهيكل فارغ. اجعله جاهزًا للإرسال كما هو، مع بقاء الإرسال نفسه رهين موافقة صريحة.");
    }
    if (analysis.requiresConfirmation) {
      parts.push("قاعدة الموافقة: قبل أي إرسال أو نشر أو مشاركة أو حذف أو دفع أو اتصال أو تغيير إعدادات مهمة، أضف confirm بسؤال صريح يعرض المستلم والنص الكامل، وانتظر موافقة المستخدم. لا تباشر الخطوة أبدًا قبلها.");
    }
    if (analysis.needsLocation && location && Number.isFinite(Number(location.lat))) {
      parts.push("موقع المستخدم الحالي (بإذنه): خط عرض " + location.lat + "، خط طول " + location.lng +
        (Number.isFinite(Number(location.accuracy)) ? "، الدقة ±" + Math.round(Number(location.accuracy)) + "م" : "") +
        ". استخدمه باختصار، وابنِ روابط خرائط Google حقيقية بصيغة https://www.google.com/maps/search/?api=1&query=... ولا تخترع روابط مختصرة.");
    } else if (analysis.googleLinks && analysis.googleLinks.length) {
      parts.push("روابط Google المقترحة من التحليل (اعرضها كما هي عند الحاجة):\n" +
        analysis.googleLinks.map((l) => "- " + l.label + ": " + l.url).join("\n"));
    }
    if (analysis.splitScreen) {
      parts.push("تقسيم الشاشة: نفّذ عبر فتح التطبيق الأول ثم قائمة التطبيقات الأخيرة واختيار «تقسيم الشاشة» إن ظهر عنصرها على الشاشة، ثم الثاني. لا تعلن نجاح التقسيم إلا إذا أظهرت الشاشة التطبيقين معًا؛ إن منعه الجهاز فقل ذلك بصراحة واترك التطبيقين مفتوحين.");
    }
    parts.push("اعمل دائمًا لصالح المستخدم بأسرع طريق آمن: افهم المقصد لا الحرف، ولا تنفّذ خطوة مدمرة أو مرسلة دون موافقة.");
    return parts.join("\n\n");
  }

  function locationContextLine(location) {
    if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lng))) return "";
    return "الموقع الحالي: " + location.lat + "," + location.lng;
  }

  /* الموقع بلا فشل ذاتي: يرجّع null بدل رمي خطأ عند الرفض/الغياب/المهلة */
  function getCurrentLocation({ geolocation, timeoutMs = 8000 } = {}) {
    return new Promise((resolve) => {
      try {
        const geo = geolocation || (typeof navigator !== "undefined" ? navigator.geolocation : null);
        if (!geo || typeof geo.getCurrentPosition !== "function") return resolve(null);
        let settled = false;
        const done = (v) => { if (!settled) { settled = true; resolve(v); } };
        const timer = setTimeout(() => done(null), Math.max(1000, timeoutMs));
        geo.getCurrentPosition(
          (pos) => {
            clearTimeout(timer);
            const c = (pos && pos.coords) || {};
            const lat = Number(c.latitude), lng = Number(c.longitude);
            done(Number.isFinite(lat) && Number.isFinite(lng)
              ? { lat, lng, accuracy: Number.isFinite(Number(c.accuracy)) ? Number(c.accuracy) : null }
              : null);
          },
          () => { clearTimeout(timer); done(null); },
          { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 120000 }
        );
      } catch (e) {
        resolve(null);
      }
    });
  }

  const api = {
    analyzeCommand,
    describeAnalysis,
    contextForModel,
    buildGoogleLinks,
    mapsSearchUrl,
    mapsDirectionsUrl,
    googleSearchUrl,
    getCurrentLocation,
    locationContextLine,
    normalize,
    _test: { KNOWN_APPS, findKnownApps, CONFIRM_PATTERNS }
  };
  if (typeof window !== "undefined") window.AsoCommandEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
