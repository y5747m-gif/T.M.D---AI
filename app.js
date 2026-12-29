"use strict";

/* ===========================================================================
   ASO (آسو الأذرع الأخطبوطية) — Complete Application Script
   Architect, Developer & Designer: ياسين عمرو
   =========================================================================== */

/* =========================================================
   1. GLOBAL STATE + SAFE LOCAL STORAGE
   ========================================================= */
const STORAGE_KEYS = {
  messages: "tmd_messages",
  conversations: "tmd_conversations",
  theme: "tmd_theme",
  model: "tmd_model",
  minimaxBilling: "tmd_minimax_billing",
  floatingBubble: "tmd_float_enabled",
  aiMode: "tmd_ai_mode",
  proCode: "tmd_pro_code",
  skill: "tmd_active_skill",
  webSearch: "tmd_web_search"
};

function safeGetItem(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.warn("LocalStorage read failed:", key, error);
    return null;
  }
}

function safeSetItem(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn("LocalStorage write failed:", key, error);
    return false;
  }
}

function safeRemoveItem(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    console.warn("LocalStorage remove failed:", key, error);
  }
}


const AI_MODES = {
  competition: {
    title: "وضع المنافسة",
    label: "منافسة",
    placeholder: "اكتب موضوع البحث لتتنافس أداتان ذكيتان على أفضل نتيجة...",
    description: "يشغّل مسارين مستقلين للموضوع نفسه، ثم يعرض نتيجتين واضحتين لتختار النتيجة المرضية.",
    steps: ["محرك أول", "محرك ثانٍ", "اختيار النتيجة"],
    directive: "أنت في وضع المنافسة. عالج طلب المستخدم عبر نتيجتين مستقلتين بأسلوبين مختلفين، ثم اختم بملخص يساعد المستخدم على اختيار النتيجة الأنسب. لا تخلط النتيجتين، واجعل كل نتيجة كاملة ومنظمة.",
    engineA: "أنت المحرك الأول في وضع المنافسة داخل ASO (آسو الأذرع الأخطبوطية). قدّم نتيجة دقيقة ومنظمة ومحافظة على الموثوقية، مع نقاط واضحة وخلاصة عملية.",
    engineB: "أنت المحرك الثاني في وضع المنافسة داخل ASO (آسو الأذرع الأخطبوطية). قدّم نتيجة مستقلة من زاوية مختلفة وأكثر إبداعًا، مع ترتيب واضح وخلاصة قابلة للتنفيذ."
  },
  comparison: {
    title: "وضع المقارنة",
    label: "مقارنة",
    placeholder: "اكتب الشيئين المحتار بينهما لأقارن وأرشّح الأفضل...",
    description: "يقارن بين خيارين أو أكثر بمعايير استخدام حقيقية، ثم يرشّح الحل الأمثل بوضوح.",
    steps: ["معايير", "جدول مقارنة", "ترشيح نهائي"],
    directive: "أنت في وضع المقارنة. استخرج الخيارات التي يريد المستخدم المقارنة بينها، وحدد معايير عادلة، ثم قدّم جدول مقارنة مختصرًا، واذكر الخيار الأفضل حسب الاستخدام العملي مع سبب واضح. إذا كانت الخيارات غير واضحة فاطلب توضيحًا قصيرًا أولًا."
  },
  "deep-search": {
    title: "وضع البحث العميق",
    label: "بحث عميق",
    placeholder: "اكتب موضوع البحث العميق وسأرتبه بمصادر ومحاور موثوقة...",
    description: "ينظم بحثًا موسعًا: محاور، مصادر موثوقة، ترتيب النتائج، خلاصة، ونقاط تحقق.",
    steps: ["محاور البحث", "مصادر موثوقة", "ملخص مرتب"],
    directive: "أنت في وضع البحث العميق. قدّم بحثًا مرتبًا وشاملًا حول طلب المستخدم: عرّف السؤال، قسّم المحاور، اذكر مصادر موثوقة ومعتمدة أو أنواع المصادر المناسبة، رتّب النتائج حسب الأهمية، واختم بخلاصة وتوصيات. لا تخترع روابط أو مراجع غير مؤكدة؛ إذا احتاج الموضوع معلومات لحظية غير متاحة من السياق فوضّح ذلك واطلب روابط أو ملفات داعمة."
  }
};

function isValidAiMode(mode) {
  return Object.prototype.hasOwnProperty.call(AI_MODES, mode);
}

function normalizeAiMode(mode) {
  return isValidAiMode(mode) ? mode : "";
}

/* ---------------------------------------------------------
   مهارات ASO اليومية — الكتالوج المشترك skills-catalog.js
   --------------------------------------------------------- */
function getSkillsCatalog() {
  return (typeof window !== "undefined" && window.AsoSkills) || null;
}

function normalizeSkillId(id) {
  const raw = typeof id === "string" ? id.trim().toLowerCase() : "";
  if (!raw || raw.length > 60 || !/^[a-z0-9-]+$/.test(raw)) return "";
  const catalog = getSkillsCatalog();
  // الكتالوج يُحمَّل عند الطلب: قبل تحميله نُبقي المعرّف السليم الشكل
  // (الخادم يتحقق منه فعليًا عند الإرسال) حتى لا تُفقد المهارة المحفوظة.
  if (!catalog || typeof catalog.isValidSkillId !== "function") return raw;
  return catalog.isValidSkillId(raw) ? raw : "";
}

function activeSkill() {
  const catalog = getSkillsCatalog();
  return catalog && state.skill ? catalog.getSkill(state.skill) : null;
}

/*
 * توجيه المهارة يُرسل من الواجهة كحقل metadata مستقل باسم skill، والخادم
 * (api/chat.js) هو من يبني التوجيه من الكتالوج نفسه ويحقنه في آخر رسالة
 * مستخدم، حتى لا يمكن التلاعب به من المتصفح.
 * الدالة التالية تبني نفس النص محليًا للمعاينة والاختبارات.
 */
function withSkillInstruction(content, skillId) {
  const catalog = getSkillsCatalog();
  const normalized = normalizeSkillId(skillId === undefined ? state.skill : skillId);
  if (!catalog || !normalized) return content || "";
  const prompt = catalog.buildSkillPrompt(normalized);
  if (!prompt) return content || "";
  const body = (content || "").trim();
  return body ? `${prompt}\n\nطلب المستخدم:\n${body}` : prompt;
}

function applyWithSkill(content, skillId) {
  return withSkillInstruction(content, skillId);
}

function safeReadJSON(key, fallback) {
  const raw = safeGetItem(key);
  if (raw == null || raw === "") return fallback;
  try {
    return JSON.parse(raw);
  } catch (error) {
    console.warn("Invalid JSON in LocalStorage; resetting key:", key, error);
    safeRemoveItem(key);
    return fallback;
  }
}

function safeRole(role) {
  return role === "assistant" || role === "user" || role === "error" ? role : "assistant";
}

function sanitizeMessageForStorage(message) {
  if (!message || typeof message !== "object") return null;
  const role = safeRole(message.role);
  const content = typeof message.content === "string" ? message.content.slice(0, 20000) : "";
  if (!content && !message.fileName && !message.imageName) return null;

  const clean = {
    role,
    content
  };

  if (typeof message.mode === "string" && isValidAiMode(message.mode)) clean.mode = message.mode;
  if (typeof message.skill === "string" && normalizeSkillId(message.skill)) clean.skill = normalizeSkillId(message.skill);
  if (typeof message.fileName === "string") clean.fileName = message.fileName.slice(0, 180);
  if (typeof message.imageName === "string") clean.imageName = message.imageName.slice(0, 180);
  if (typeof message.model === "string") clean.model = message.model.slice(0, 80);
  if (message.provider === "groq" || message.provider === "minimax") clean.provider = message.provider;
  if (message.notice && typeof message.notice.text === "string") {
    clean.notice = {
      type: typeof message.notice.type === "string" ? message.notice.type.slice(0, 40) : "info",
      text: message.notice.text.slice(0, 800)
    };
  }
  if (message.usage && typeof message.usage === "object") {
    clean.usage = {};
    ["prompt_tokens", "completion_tokens", "total_tokens", "cached_tokens"].forEach((key) => {
      const value = Number(message.usage[key]);
      if (Number.isFinite(value) && value >= 0) clean.usage[key] = value;
    });
    if (!Object.keys(clean.usage).length) delete clean.usage;
  }
  if (message.web && typeof message.web === "object") {
    const count = Number(message.web.count);
    if (Number.isFinite(count) && count >= 0) clean.web = { ok: message.web.ok === true, count };
  }

  // لا نحفظ بيانات الصور أو نصوص الملفات الطويلة في LocalStorage حفاظًا على الخصوصية والأداء.
  return clean;
}

function sanitizeMessagesForStorage(messages, limit = 50) {
  if (!Array.isArray(messages)) return [];
  return messages
    .map(sanitizeMessageForStorage)
    .filter(Boolean)
    .slice(-limit);
}

function sanitizeConversationsForStorage(conversations) {
  if (!Array.isArray(conversations)) return [];
  return conversations
    .map((conversation) => {
      if (!conversation || typeof conversation !== "object") return null;
      const messages = sanitizeMessagesForStorage(conversation.messages, 50);
      const title = typeof conversation.title === "string" && conversation.title.trim()
        ? conversation.title.trim().slice(0, 80)
        : "محادثة جديدة";
      return {
        id: Number.isFinite(Number(conversation.id)) ? Number(conversation.id) : Date.now(),
        title,
        messages,
        active: Boolean(conversation.active)
      };
    })
    .filter(Boolean)
    .slice(-30);
}

const state = {
  messages: sanitizeMessagesForStorage(safeReadJSON(STORAGE_KEYS.messages, []), 50),
  conversations: sanitizeConversationsForStorage(safeReadJSON(STORAGE_KEYS.conversations, [])),
  theme: safeGetItem(STORAGE_KEYS.theme) === "light" ? "light" : "dark",
  model: safeGetItem(STORAGE_KEYS.model) || "openai/gpt-oss-120b",
  aiMode: normalizeAiMode(safeGetItem(STORAGE_KEYS.aiMode)),
  skill: normalizeSkillId(safeGetItem(STORAGE_KEYS.skill)),
  webSearch: safeGetItem(STORAGE_KEYS.webSearch) === "1",
  floatingBubbleEnabled: safeGetItem(STORAGE_KEYS.floatingBubble) !== "0",
  busy: false,
  controller: null,
  abortReason: "",
  selectedImage: null,
  selectedDocument: null,
  imageMode: "analyze",
  lastCreatorResponseIndex: -1,
  // Set to true after MiniMax reports an empty balance (code 1008),
  // so the UI can warn the user before the next attempt.
  minimaxBillingBlocked: safeGetItem(STORAGE_KEYS.minimaxBilling) === "1"
};

const MODELS = {
  fast: "openai/gpt-oss-20b",
  smart: "openai/gpt-oss-120b",
  vision: "qwen/qwen3.8-27b",
  minimax: "MiniMax-M3"
};

const VALID_MODELS = new Set([
  MODELS.fast,
  MODELS.smart,
  MODELS.vision,
  MODELS.minimax
]);

const REQUEST_TIMEOUT_MS = 60000;
const MINIMAX_REQUEST_TIMEOUT_MS = 120000;

/* اشتراك Aso Pro هو المصدر الوحيد للوصول إلى MiniMax ومهمة اليوم.
   المفتاح متوافق مع الفقاعة العائمة حتى تتطابق الحالة في الواجهتين. */
const TMD_PLAN_KEY = "tmd_float_plan";
const TMD_DAILY_MISSION_KEY = "tmd_pro_daily_mission";
const TMD_DAILY_MISSIONS = [
  {
    title: "حلّل قرارًا واحدًا بوضوح",
    description: "حوّل قرارًا مهنيًا أو شخصيًا إلى خيارات، معايير، وخطوة تالية عملية خلال خمس دقائق.",
    prompt: "هذه مهمة ASO (آسو الأذرع الأخطبوطية) اليومية: ساعدني في تحليل قرار واحد. اسألني أولًا عن القرار، ثم رتّب الخيارات والمعايير، واقترح خطوة تالية عملية ومختصرة."
  },
  {
    title: "حوّل فكرة إلى خطة تنفيذ",
    description: "قسّم فكرة واحدة إلى أول ثلاث خطوات قابلة للإنجاز اليوم، مع ترتيب الأولويات.",
    prompt: "هذه مهمة ASO (آسو الأذرع الأخطبوطية) اليومية: حوّل فكرتي إلى خطة تنفيذ قصيرة. اسألني عن الفكرة، ثم أعطني أول ثلاث خطوات واقعية بترتيب الأولوية."
  },
  {
    title: "ابنِ ملخصًا يحسم الأولويات",
    description: "اجمع المعلومات المتفرقة في ملخص واضح يبين ما يجب فعله الآن وما يمكن تأجيله.",
    prompt: "هذه مهمة ASO (آسو الأذرع الأخطبوطية) اليومية: ساعدني على ترتيب أولوياتي. اسألني عن مهامي، ثم أنشئ ملخصًا قصيرًا يحدد ما أنجزه الآن وما أؤجله ولماذا."
  }
];

function tmdTodayKey() {
  const now = new Date();
  return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
}

function hasTmdPro() {
  return safeReadJSON(TMD_PLAN_KEY, "free") === "minimax";
}

/*
 * كود اشتراك Aso Pro — يُرسل مع كل طلب MiniMax ويتحقق منه الخادم
 * فعليًا عبر PRO_PLAN_CODES (وليس الواجهة فقط).
 */
function getProCode() {
  return (safeGetItem(STORAGE_KEYS.proCode) || "").trim();
}

function setProCode(code) {
  const value = String(code || "").trim();
  if (!value) return;
  safeSetItem(STORAGE_KEYS.proCode, value);
  safeSetItem(TMD_PLAN_KEY, JSON.stringify("minimax"));
}

function clearProCode() {
  safeRemoveItem(STORAGE_KEYS.proCode);
  safeSetItem(TMD_PLAN_KEY, JSON.stringify("free"));
}

/* نافذة تفعيل كود الاشتراك */
function openProCodeModal() {
  const backdrop = document.getElementById("proCodeModalBackdrop");
  const input = document.getElementById("proCodeInput");
  const errorEl = document.getElementById("proCodeError");
  if (!backdrop) return;
  if (errorEl) errorEl.textContent = "";
  if (input) input.value = getProCode();
  backdrop.classList.remove("hidden");
  window.setTimeout(() => input?.focus(), 60);
}

function closeProCodeModal() {
  document.getElementById("proCodeModalBackdrop")?.classList.add("hidden");
}

function getTmdDailyMission() {
  const day = tmdTodayKey();
  const seed = Number(day.replace(/-/g, ""));
  const index = Number.isFinite(seed) ? seed % TMD_DAILY_MISSIONS.length : 0;
  return { ...TMD_DAILY_MISSIONS[index], day, index };
}

function readTmdDailyMissionState() {
  const stored = safeReadJSON(TMD_DAILY_MISSION_KEY, null);
  const mission = getTmdDailyMission();
  return stored && stored.day === mission.day ? stored : { day: mission.day, completed: false };
}

function completeTmdDailyMission() {
  const mission = getTmdDailyMission();
  safeSetItem(TMD_DAILY_MISSION_KEY, JSON.stringify({
    day: mission.day,
    mission: mission.index,
    completed: true,
    completedAt: Date.now()
  }));
  updateTmdDailyMissionUI();
}

function updateTmdDailyMissionUI() {
  const card = document.getElementById("dailyMission");
  const title = document.getElementById("dailyMissionTitle");
  const description = document.getElementById("dailyMissionDescription");
  const meta = document.getElementById("dailyMissionMeta");
  const lock = document.getElementById("dailyMissionLock");
  const button = document.getElementById("dailyMissionButton");
  if (!card || !title || !description || !meta || !lock || !button) return;

  const mission = getTmdDailyMission();
  const progress = readTmdDailyMissionState();
  const pro = hasTmdPro();
  const completed = pro && progress.completed === true;

  title.textContent = mission.title;
  description.textContent = mission.description;
  card.classList.toggle("is-locked", !pro);
  card.classList.toggle("is-complete", completed);

  if (!pro) {
    lock.textContent = "PRO";
    meta.textContent = "متاحة باشتراك Aso Pro المدفوع فقط · لا تشمل الخطط أرصدة يومية تلقائية";
    button.textContent = "تتطلب Pro";
    button.setAttribute("aria-label", "مهمة اليوم متاحة في اشتراك Aso Pro المدفوع فقط");
    return;
  }

  if (completed) {
    lock.textContent = "تم";
    meta.textContent = "أُنجزت مهمة اليوم · يعود تحدٍّ جديد عند بدء اليوم التالي";
    button.textContent = "أُنجزت اليوم";
    button.setAttribute("aria-label", "مهمة اليوم مكتملة");
  } else {
    lock.textContent = "PRO";
    meta.textContent = "تحدٍّ واحد كل يوم لنسخة Aso Pro · المهمة لا تمنح رصيدًا أو نقاطًا";
    button.textContent = "ابدأ المهمة";
    button.setAttribute("aria-label", "ابدأ مهمة Aso Pro اليومية");
  }
}

/* أيقونات SVG خطية موحّدة مستوحاة من Lucide. */
const UI_ICONS = {
  sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(-24 12 12)"><ellipse cx="12" cy="12" rx="9" ry="3.8"/><circle cx="4.9" cy="14.4" r="1.3" fill="currentColor" stroke="none"/></g><circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  volume: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  paperclip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.6-9.6a4 4 0 0 1 5.7 5.7l-9.7 9.6a2 2 0 0 1-2.8-2.8l8.9-8.9"/></svg>',
  message: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m8 12 2.5 2.5L16 9"/></svg>',
  square: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
  send: '<svg class="send-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/></svg>'
};

/* شعار البوت في المحادثة = النجمة البلورية الرسمية (Prism-Star) — شكل بلا حروف */
const BOT_STAR_MARK_SVG =
  '<svg class="bot-spark-logo" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">' +
  '<defs><linearGradient id="botStarGold" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">' +
  '<stop offset="0%" stop-color="#D8FFF2"/><stop offset="45%" stop-color="#7CFFB2"/><stop offset="100%" stop-color="#0E9F7A"/>' +
  "</linearGradient></defs>" +
  '<path d="M12 2.6 L14.1 9.9 L21.4 12 L14.1 14.1 L12 21.4 L9.9 14.1 L2.6 12 L9.9 9.9 Z" fill="url(#botStarGold)"/>' +
  '<path d="M12 2.6 L14.1 9.9 L12 12 Z" fill="#FFFFFF" fill-opacity="0.4"/>' +
  '<circle cx="12" cy="12" r="2.2" fill="#12100C" stroke="url(#botStarGold)" stroke-width="0.7"/>' +
  '<circle cx="12" cy="12" r="0.9" fill="#D8FFF2"/>' +
  "</svg>";

function botSparkHTML() {
  return BOT_STAR_MARK_SVG;
}

if (!VALID_MODELS.has(state.model)) {
  state.model = MODELS.smart;
  safeSetItem(STORAGE_KEYS.model, state.model);
}


/* =========================================================
   2. CREATOR & IDENTITY RESPONSES LIBRARY (ياسين عمرو)
   ========================================================= */
const CREATOR_RESPONSES = [
  `أنا **ASO (آسو الأذرع الأخطبوطية)**، مساعد ذكاء اصطناعي فائق التطور. صمّمني وطوّرني وبرمجني **ياسين عمرو** بالكامل، لتقديم تجربة ذكية وسريعة واحترافية.`,

  `الفضل في وجودي وابتكاري يعود لمصمم ومطور الأداة **ياسين عمرو**؛ فقد صُمم كل جزء في هذا النظام بأحدث تقنيات الذكاء الاصطناعي.`,

  `صمّمني وطوّرني **ياسين عمرو**. قام ببرمجة نظامي وهندسة الواجهة التفاعلية ونظام المحادثة الذكي ليضمن تجربة استثنائية وسلسة.`,

  `أنا ثمرة رؤية وإبداع **ياسين عمرو**، حيث اجتمع التصميم العصري الفاخر مع الذكاء الاصطناعي فائق السرعة في منصة **ASO (آسو الأذرع الأخطبوطية)**.`,

  `مصمم ومطور هذه الأداة هو **ياسين عمرو**، ويعود إليه تصميم الواجهات وبرمجة خوارزميات المحادثة وتحليل المستندات والصور.`,

  `تمت هندستي وبنائي بواسطة **ياسين عمرو**، بهدف تقديم رفيق ذكاء اصطناعي فائق الدقة والقوة في معالجة النصوص، الملفات، والصور، والبث المباشر للشاشة.`,

  `أنا نظام ذكاء اصطناعي صممه وطوّره **ياسين عمرو**؛ كل تفصيلة بصرية وبرمجية تراها هنا صيغت بعناية وشغف.`,

  `تكويني التقني وتصميمي البصري يعودان إلى **ياسين عمرو**، لتكون هذه الأداة مساعدك الاحترافي الأسرع والأجمل.`,

  `مصمم الأداة ومطورها: **ياسين عمرو**، وقد صيغت خوارزمياتي بعناية فائقة لأكون في خدمتك دائماً بأعلى جودة.`,

  `تمت برمجتي وصياغة واجهتي بواسطة **ياسين عمرو**، بواجهة متجاوبة وفقاعة شفافة ذكية فوق النظام.`,

  `أنا **ASO (آسو الأذرع الأخطبوطية)**، ومصممي ومطوّري هو **ياسين عمرو**. إذا كان لديك أي استفسار أو مهمة، فأنا جاهز تماماً لمساعدتك.`
];

function getDynamicCreatorResponse() {
  let nextIndex;
  do {
    nextIndex = Math.floor(Math.random() * CREATOR_RESPONSES.length);
  } while (nextIndex === state.lastCreatorResponseIndex && CREATOR_RESPONSES.length > 1);

  state.lastCreatorResponseIndex = nextIndex;
  return CREATOR_RESPONSES[nextIndex];
}

function isCreatorOrIdentityQuestion(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.trim().toLowerCase();

  const patterns = [
    /من\s*(صممك|طورك|برمجك|صنعك|سواك|عملك|أنشأك|انشاك|خلقك|بناك|ابتكرك)/i,
    /مين\s*(صممك|طورك|برمجك|صنعك|سواك|عملك|أنشأك|انشاك|بناك|ابتكرك|اللي\s*عملك|اللي\s*سواك)/i,
    /من\s*هو\s*(مطورك|مصممك|مبرمجك|صانعك|صاحبك|مالكك)/i,
    /مين\s*(مطورك|مصممك|مبرمجك|صانعك|صاحبك)/i,
    /من\s*صاحب\s*(الموقع|الأداة|المنصة|البرنامج|التطبيق)/i,
    /من\s*(برمج|صمم|طور|صنع|بنى)\s*(هذا|هذه)?\s*(الموقع|الأداة|المنصة|الذكاء)/i,
    /ما\s*(هو\s*)?تكوينك/i,
    /من\s*أنت|من\s*انت|عرف\s*بنفسك/i,
    /من\s*هو\s*ياسين|من\s*ياسين|ياسين\s*عمرو/i,
    /who\s*(made|created|designed|developed|programmed|built)\s*(you|this)/i,
    /who\s*is\s*(your\s*)?(developer|creator|designer|author|maker)/i,
    /who\s*are\s*you/i
  ];

  return patterns.some(pattern => pattern.test(clean));
}


/* =========================================================
   3. GOLD STARLIGHT ENGINE (لمعان نجوم ASO (آسو الأذرع الأخطبوطية) الذهبي)
   Layered parallax stars over pure charcoal, warm gold dust glow,
   4-point star flares, and rare golden shooting stars.
   ========================================================= */
class StarfieldEngine {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext("2d");
    // No 2D context (disabled canvas, blocked renderer, resource limits):
    // skip the starfield instead of throwing and freezing the whole boot.
    if (!this.ctx) return;

    this.layers = [];
    this.meteors = [];
    this.nebulae = [];
    this.running = false;
    this.densityMultiplier = 2; // 1: calm, 2: balanced, 3: dense
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const deviceMemory = Number(globalThis.navigator?.deviceMemory || 0);
    const cores = Number(globalThis.navigator?.hardwareConcurrency || 0);
    this.lowPowerDevice = window.matchMedia?.("(max-width: 720px)").matches ||
      (deviceMemory > 0 && deviceMemory <= 4) || (cores > 0 && cores <= 4);
    this.frameInterval = this.lowPowerDevice ? 45 : 32;
    this.maxCanvasDpr = this.lowPowerDevice ? 1.2 : 1.65;
    this.dpr = Math.min(this.maxCanvasDpr, window.devicePixelRatio || 1);

    // Pointer parallax (normalized -0.5..0.5, eased every frame).
    this.pointerTarget = { x: 0, y: 0 };
    this.pointerEased = { x: 0, y: 0 };

    this.nebulaCanvas = document.createElement("canvas");
    this.nebulaCtx = this.nebulaCanvas.getContext("2d");

    this.reducedMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.nextMeteorTime = Date.now() + 5500;
    this.frameHandle = null;
    this.frameTimeout = null;

    this.init();
  }

  init() {
    this.resize();
    this.createScene();
    this.bindEvents();
    this.start();
  }

  setDensity(level) {
    if (!this.ctx || !this.layers) return; // Starfield is disabled on this device.
    const next = Math.max(1, Math.min(3, level));
    if (next === this.densityMultiplier && this.layers.length) return;
    this.densityMultiplier = next;
    this.createScene();
    if (!this.running) this.renderFrame(Date.now());
  }

  resize() {
    if (!this.canvas || !this.ctx) return;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(this.maxCanvasDpr || 1.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.paintNebulaLayer();
  }

  /* ---------- Scene construction ---------- */

  createScene() {
    if (!this.ctx || !this.layers) return;
    this.createNebulae();
    this.createStars();
    this.paintNebulaLayer();
  }

  createNebulae() {
    const base = Math.max(this.width, this.height);
    // The violet cosmic scene is gone. Only a faint warm-gold ambient haze
    // survives, so the room stays charcoal while the stars still glimmer.
    this.nebulae = [
      { fx: 0.2, fy: 0.18, radius: base * 0.5, color: "rgba(25, 240, 195, 0.045)", driftA: 0.00016, driftR: 0.045 },
      { fx: 0.82, fy: 0.74, radius: base * 0.44, color: "rgba(25, 240, 195, 0.03)", driftA: 0.00013, driftR: 0.04 },
      { fx: 0.66, fy: 0.2, radius: base * 0.34, color: "rgba(138, 109, 31, 0.035)", driftA: 0.00018, driftR: 0.03 },
      { fx: 0.3, fy: 0.82, radius: base * 0.4, color: "rgba(25, 240, 195, 0.03)", driftA: 0.00014, driftR: 0.035 }
    ];
  }

  paintNebulaLayer() {
    if (!this.nebulaCtx || !this.width || !this.height) return;
    this.nebulaCanvas.width = Math.max(1, Math.round(this.width / 2));
    this.nebulaCanvas.height = Math.max(1, Math.round(this.height / 2));
    const nctx = this.nebulaCtx;
    const w = this.nebulaCanvas.width;
    const h = this.nebulaCanvas.height;

    nctx.clearRect(0, 0, w, h);
    for (const blob of this.nebulae) {
      const cx = blob.fx * w;
      const cy = blob.fy * h;
      const r = blob.radius / 2;
      const gradient = nctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      gradient.addColorStop(0, blob.color);
      gradient.addColorStop(0.55, blob.color.replace(/[\d.]+\)$/, (m) => (parseFloat(m) * 0.45).toFixed(3) + ")"));
      gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
      nctx.fillStyle = gradient;
      nctx.fillRect(0, 0, w, h);
    }
  }

  createStars() {
    const area = this.width * this.height;
    const base = Math.floor(area / (this.lowPowerDevice ? 5200 : 4200));
    const total = Math.min(this.lowPowerDevice ? 180 : 250, Math.max(72, Math.floor(base * (this.densityMultiplier * 0.46))));

    // Warm gold starlight: champagne, muted gold, antique gold and pearl.
    const palette = [
      { color: "255, 248, 226", weight: 0.34 },
      { color: "124, 255, 178", weight: 0.3 },
      { color: "25, 240, 195", weight: 0.17 },
      { color: "255, 255, 255", weight: 0.11 },
      { color: "184, 176, 152", weight: 0.08 }
    ];

    const pickColor = () => {
      let roll = Math.random();
      for (const entry of palette) {
        if (roll < entry.weight) return entry.color;
        roll -= entry.weight;
      }
      return palette[0].color;
    };

    // Three depth layers: far gold dust, mid stars, bright foreground flares.
    const layerSpecs = [
      { share: 0.5, depth: 0.22, size: [0.4, 0.9], alpha: [0.18, 0.5], glintChance: 0.02 },
      { share: 0.34, depth: 0.55, size: [0.7, 1.35], alpha: [0.28, 0.68], glintChance: 0.22 },
      { share: 0.16, depth: 1, size: [1.1, 2.2], alpha: [0.44, 0.92], glintChance: 0.72 }
    ];

    this.layers = layerSpecs.map((spec) => {
      const count = Math.max(8, Math.round(total * spec.share));
      const stars = [];
      for (let i = 0; i < count; i++) {
        stars.push({
          x: Math.random() * this.width,
          y: Math.random() * this.height,
          size: spec.size[0] + Math.random() * (spec.size[1] - spec.size[0]),
          color: pickColor(),
          baseAlpha: spec.alpha[0] + Math.random() * (spec.alpha[1] - spec.alpha[0]),
          twinkleSpeed: Math.random() * 1.1 + 0.4,
          twinkleOffset: Math.random() * Math.PI * 2,
          driftX: (Math.random() - 0.5) * 0.06 * (0.4 + spec.depth),
          driftY: (Math.random() - 0.5) * 0.06 * (0.4 + spec.depth),
          glint: Math.random() < spec.glintChance
        });
      }
      return { depth: spec.depth, stars };
    });
  }

  /* ---------- Meteors ---------- */

  addMeteor() {
    const fromLeft = Math.random() < 0.5;
    const startX = fromLeft
      ? Math.random() * this.width * 0.35
      : this.width * 0.45 + Math.random() * this.width * 0.55;
    const startY = Math.random() * this.height * 0.35;
    const speed = Math.random() * 5.5 + 8.5;
    const angle = (Math.PI / 4) + (Math.random() * 0.35 - 0.175);
    const direction = fromLeft ? 1 : -1;
    const hues = ["255, 248, 226", "124, 255, 178", "25, 240, 195"];

    this.meteors.push({
      x: startX,
      y: startY,
      length: Math.random() * 125 + 85,
      speed,
      dx: Math.cos(angle) * speed * direction,
      dy: Math.sin(angle) * speed,
      life: 0,
      maxLife: Math.random() * 42 + 38,
      hue: hues[Math.floor(Math.random() * hues.length)]
    });
  }

  /* ---------- Events & lifecycle ---------- */

  bindEvents() {
    let resizeTimer = null;
    const handleResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        this.resize();
        this.createScene();
        if (!this.running) this.renderFrame(Date.now());
      }, 150);
    };

    window.addEventListener("resize", handleResize);
    window.addEventListener("orientationchange", handleResize);

    window.addEventListener("mousemove", (e) => {
      this.pointerTarget.x = (e.clientX / this.width) - 0.5;
      this.pointerTarget.y = (e.clientY / this.height) - 0.5;
    }, { passive: true });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden || this.canvas.style.display === "none") {
        this.stop();
      } else {
        this.start();
      }
    });
  }

  start() {
    if (!this.ctx || this.running) return;
    if (this.reducedMotion) {
      this.renderFrame(Date.now());
      return;
    }
    this.running = true;
    this.animate();
  }

  stop() {
    this.running = false;
    if (this.frameTimeout) {
      clearTimeout(this.frameTimeout);
      this.frameTimeout = null;
    }
    if (this.frameHandle) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = null;
    }
  }

  /* ---------- Rendering ---------- */

  drawStar(star, time, offsetX, offsetY) {
    const twinkle = this.reducedMotion ? 0 : Math.sin(time * 0.002 * star.twinkleSpeed + star.twinkleOffset) * 0.55;
    const alpha = Math.max(0.08, Math.min(0.98, star.baseAlpha + twinkle));
    const x = star.x + offsetX;
    const y = star.y + offsetY;

    // Soft halo around brighter cosmic stars
    if (star.size > 1.25 && alpha > 0.35) {
      this.ctx.fillStyle = "rgba(" + star.color + ", " + (alpha * 0.16).toFixed(3) + ")";
      this.ctx.beginPath();
      this.ctx.arc(x, y, star.size * 3.1, 0, Math.PI * 2);
      this.ctx.fill();
    }

    this.ctx.fillStyle = "rgba(" + star.color + ", " + alpha.toFixed(3) + ")";
    this.ctx.beginPath();
    this.ctx.arc(x, y, star.size, 0, Math.PI * 2);
    this.ctx.fill();

    // Bright foreground stars get a crisp four-point gold cross flare plus a
    // shorter diagonal diamond, so the "لمعان النجوم" reads clearly.
    if (star.glint && alpha > 0.3) {
      const reach = star.size * 6.2 * alpha;
      this.ctx.strokeStyle = "rgba(" + star.color + ", " + (alpha * 0.5).toFixed(3) + ")";
      this.ctx.lineWidth = 0.8;
      this.ctx.beginPath();
      this.ctx.moveTo(x - reach, y);
      this.ctx.lineTo(x + reach, y);
      this.ctx.moveTo(x, y - reach);
      this.ctx.lineTo(x, y + reach);
      this.ctx.stroke();

      const diagonal = reach * 0.42;
      this.ctx.strokeStyle = "rgba(255, 244, 208, " + (alpha * 0.28).toFixed(3) + ")";
      this.ctx.lineWidth = 0.6;
      this.ctx.beginPath();
      this.ctx.moveTo(x - diagonal, y - diagonal);
      this.ctx.lineTo(x + diagonal, y + diagonal);
      this.ctx.moveTo(x - diagonal, y + diagonal);
      this.ctx.lineTo(x + diagonal, y - diagonal);
      this.ctx.stroke();
    }
  }

  drawMeteors() {
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.x += m.dx;
      m.y += m.dy;
      m.life++;

      const progress = m.life / m.maxLife;
      const alpha = Math.max(0, Math.sin(Math.min(1, progress) * Math.PI));
      const tailX = m.x - m.dx * (m.length / m.speed);
      const tailY = m.y - m.dy * (m.length / m.speed);

      const trail = this.ctx.createLinearGradient(m.x, m.y, tailX, tailY);
      trail.addColorStop(0, "rgba(" + m.hue + ", " + (alpha * 0.85).toFixed(3) + ")");
      trail.addColorStop(1, "rgba(" + m.hue + ", 0)");

      this.ctx.strokeStyle = trail;
      this.ctx.lineWidth = 1.75;
      this.ctx.lineCap = "round";
      this.ctx.beginPath();
      this.ctx.moveTo(m.x, m.y);
      this.ctx.lineTo(tailX, tailY);
      this.ctx.stroke();

      // Bright head.
      this.ctx.fillStyle = "rgba(" + m.hue + ", " + alpha.toFixed(3) + ")";
      this.ctx.beginPath();
      this.ctx.arc(m.x, m.y, 1.6, 0, Math.PI * 2);
      this.ctx.fill();

      if (m.life >= m.maxLife || m.x < -m.length || m.x > this.width + m.length || m.y > this.height + m.length) {
        this.meteors.splice(i, 1);
      }
    }
  }

  renderFrame(now) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.width, this.height);

    // Ease pointer parallax.
    this.pointerEased.x += (this.pointerTarget.x - this.pointerEased.x) * 0.035;
    this.pointerEased.y += (this.pointerTarget.y - this.pointerEased.y) * 0.035;

    // Nebula glow: pre-rendered cosmic purple/cyan layer, drifting smoothly.
    if (this.nebulaCanvas.width > 1) {
      const driftX = this.reducedMotion ? 0 : Math.sin(now * 0.00003) * 24;
      const driftY = this.reducedMotion ? 0 : Math.cos(now * 0.000024) * 18;
      const parX = this.pointerEased.x * -10;
      const parY = this.pointerEased.y * -10;
      ctx.drawImage(
        this.nebulaCanvas,
        -40 + driftX + parX,
        -40 + driftY + parY,
        this.width + 80,
        this.height + 80
      );
    }

    // Star layers, far to near, each with its own parallax strength.
    for (const layer of this.layers) {
      const offsetX = this.pointerEased.x * -26 * layer.depth;
      const offsetY = this.pointerEased.y * -18 * layer.depth;

      for (const star of layer.stars) {
        if (!this.reducedMotion) {
          star.x += star.driftX;
          star.y += star.driftY;
          if (star.x < -4) star.x = this.width + 4;
          if (star.x > this.width + 4) star.x = -4;
          if (star.y < -4) star.y = this.height + 4;
          if (star.y > this.height + 4) star.y = -4;
        }
        this.drawStar(star, now, offsetX, offsetY);
      }
    }

    // Occasional shooting star.
    if (!this.reducedMotion) {
      if (now > this.nextMeteorTime) {
        this.addMeteor();
        this.nextMeteorTime = now + Math.random() * 9000 + 7000;
      }
      this.drawMeteors();
    }
  }

  animate() {
    if (!this.running) return;
    this.frameTimeout = window.setTimeout(() => {
      this.frameTimeout = null;
      if (!this.running) return;
      this.renderFrame(Date.now());
      this.animate();
    }, this.frameInterval);
  }
}


/* =========================================================
   4. USER BACKGROUND MANAGER (التخصيص الشخصي المحفوظ محلياً)
   ========================================================= */
class UserBackgroundManager {
  constructor(starfield) {
    this.starfield = starfield;
    this.storageKey = "tmd_user_bg_settings_v5";
    this.settings = this.loadSettings();

    this.layer = document.getElementById("userBgLayer");
    this.overlay = document.getElementById("bgDimOverlay");
    this.starsCanvas = document.getElementById("starsCanvas");

    this.cacheModalElements();
    this.applySettings();
    this.bindEvents();
  }

  loadSettings() {
    const defaults = {
      type: "preset",
      preset: "animated-stars",
      customDataUrl: "",
      customUrl: "",
      dim: 24,
      blur: 0,
      starsOverlay: true,
      starsDensity: 2
    };

    try {
      const saved = localStorage.getItem(this.storageKey);
      if (saved) {
        return { ...defaults, ...JSON.parse(saved) };
      }
      // Preserve custom uploaded/URL background from v4 if user had set one
      const legacyRaw = localStorage.getItem("tmd_user_bg_settings_v4");
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if ((legacy?.type === "upload" && legacy.customDataUrl) || (legacy?.type === "url" && legacy.customUrl)) {
          return {
            ...defaults,
            type: legacy.type,
            customDataUrl: legacy.customDataUrl || "",
            customUrl: legacy.customUrl || "",
            dim: Number.isFinite(legacy.dim) ? legacy.dim : defaults.dim,
            blur: Number.isFinite(legacy.blur) ? legacy.blur : defaults.blur
          };
        }
      }
    } catch (e) {
      console.warn("Could not load background settings:", e);
    }
    return defaults;
  }

  saveSettings() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.settings));
      showToast("تم حفظ وتطبيق تخصيص الخلفية الكونية بنجاح!");
    } catch (e) {
      console.warn("Failed to persist background settings in localStorage:", e);
      showToast("تم تطبيق الخلفية، ولكن حجم الصورة قد يكون كبيراً للحفظ الدائم.");
    }
  }

  applySettings() {
    const { type, preset, customDataUrl, customUrl, dim, blur, starsOverlay, starsDensity } = this.settings;

    // 1. Overlay Dim & Blur
    if (this.overlay) {
      this.overlay.style.setProperty("--bg-dim", (dim / 100).toFixed(2));
      this.overlay.style.setProperty("--bg-blur", `${blur}px`);
    }

    // 2. Stars Canvas Visibility & Density
    if (this.starsCanvas) {
      const showStars = (type === "preset" && preset === "animated-stars") || Boolean(starsOverlay);
      this.starsCanvas.style.display = showStars ? "block" : "none";
      this.starsCanvas.style.opacity = showStars ? "1" : "0";
      if (showStars) this.starfield?.start();
      else this.starfield?.stop();
    }

    if (this.starfield) {
      this.starfield.setDensity(starsDensity);
    }

    // 3. Background Layer
    if (!this.layer) return;

    if (type === "preset") {
      this.applyPresetBackground(preset);
    } else if (type === "upload" && customDataUrl) {
      this.layer.style.backgroundColor = "transparent";
      this.layer.style.backgroundImage = `url("${customDataUrl}")`;
      this.layer.style.opacity = "1";
    } else if (type === "url" && customUrl) {
      this.layer.style.backgroundColor = "transparent";
      this.layer.style.backgroundImage = `url("${customUrl}")`;
      this.layer.style.opacity = "1";
    } else {
      this.applyPresetBackground("animated-stars");
    }

    this.syncUIControls();
  }

  applyPresetBackground(preset) {
    if (!this.layer) return;

    const presets = {
      "animated-stars": "",
      "nebula": "radial-gradient(ellipse at 25% 25%, rgba(25, 240, 195, 0.34), transparent 62%), radial-gradient(ellipse at 80% 75%, rgba(25, 240, 195, 0.18), transparent 58%), #0A0A0A",
      "cyberpunk": "linear-gradient(135deg, #0A0A0A 0%, #2A2210 48%, #6B551A 100%)",
      "aurora": "linear-gradient(160deg, #0A0A0A 0%, #3A2E12 48%, #19F0C3 100%)",
      "obsidian": "#0A0A0A",
      "galaxy-gold": "radial-gradient(ellipse at 65% 25%, rgba(124, 255, 178, 0.28), rgba(25, 240, 195, 0.18) 52%, #04100D 85%)"
    };

    if (preset === "animated-stars" || !presets[preset]) {
      this.layer.style.backgroundImage = "none";
      this.layer.style.backgroundColor = "transparent";
      this.layer.style.opacity = "0";
    } else if (presets[preset].startsWith("#")) {
      this.layer.style.backgroundImage = "none";
      this.layer.style.backgroundColor = presets[preset];
      this.layer.style.opacity = "1";
    } else {
      this.layer.style.backgroundColor = "#0A0A0A";
      this.layer.style.backgroundImage = presets[preset];
      this.layer.style.opacity = "1";
    }
  }

  cacheModalElements() {
    this.modal = document.getElementById("bgCustomizerModalBackdrop");
    this.closeBtn = document.getElementById("bgCustomizerClose");
    this.tabBtns = document.querySelectorAll(".customizer-tab");
    this.tabPanes = {
      presets: document.getElementById("panePresets"),
      upload: document.getElementById("paneUpload"),
      url: document.getElementById("paneUrl")
    };
    this.presetCards = document.querySelectorAll(".preset-card");
    this.fileInput = document.getElementById("userCustomBgInput");
    this.triggerUploadBtn = document.getElementById("triggerBgUploadBtn");
    this.uploadedWrap = document.getElementById("uploadedPreviewWrap");
    this.uploadedImg = document.getElementById("uploadedPreviewImg");
    this.removeUploadedBtn = document.getElementById("removeUploadedBgBtn");
    this.urlInput = document.getElementById("bgUrlInput");
    this.applyUrlBtn = document.getElementById("applyBgUrlBtn");
    this.dimSlider = document.getElementById("bgDimRange");
    this.dimLabel = document.getElementById("dimValueLabel");
    this.blurSlider = document.getElementById("bgBlurRange");
    this.blurLabel = document.getElementById("blurValueLabel");
    this.starsOverlayToggle = document.getElementById("starsOverlayToggle");
    this.starsDensitySlider = document.getElementById("starsDensityRange");
    this.starsDensityLabel = document.getElementById("starsDensityLabel");
    this.saveBtn = document.getElementById("saveBgSettingsBtn");
    this.resetBtn = document.getElementById("resetBgBtn");
  }

  syncUIControls() {
    // Preset cards
    this.presetCards?.forEach(card => {
      const isCurrent = this.settings.type === "preset" && card.dataset.preset === this.settings.preset;
      card.classList.toggle("active", isCurrent);
    });

    // Uploaded preview
    if (this.uploadedWrap && this.uploadedImg) {
      if (this.settings.customDataUrl) {
        this.uploadedImg.src = this.settings.customDataUrl;
        this.uploadedWrap.classList.remove("hidden");
      } else {
        this.uploadedWrap.classList.add("hidden");
      }
    }

    // URL input
    if (this.urlInput) {
      this.urlInput.value = this.settings.customUrl || "";
    }

    // Sliders
    if (this.dimSlider) this.dimSlider.value = this.settings.dim;
    if (this.dimLabel) this.dimLabel.textContent = `${this.settings.dim}%`;
    if (this.blurSlider) this.blurSlider.value = this.settings.blur;
    if (this.blurLabel) this.blurLabel.textContent = `${this.settings.blur}px`;
    if (this.starsOverlayToggle) this.starsOverlayToggle.checked = Boolean(this.settings.starsOverlay);
    if (this.starsDensitySlider) this.starsDensitySlider.value = this.settings.starsDensity;
    if (this.starsDensityLabel) {
      const labels = { 1: "خفيفة", 2: "متوسطة", 3: "عالية ومكثفة" };
      this.starsDensityLabel.textContent = labels[this.settings.starsDensity] || "عالية";
    }
  }

  bindEvents() {
    // Open Customizer Triggers
    document.getElementById("openBgCustomizerBtn")?.addEventListener("click", () => this.open());
    document.getElementById("sidebarCustomizerBtn")?.addEventListener("click", () => {
      document.getElementById("closeSidebar")?.click();
      this.open();
    });
    document.getElementById("bgQuickHint")?.addEventListener("click", () => this.open());
    document.getElementById("openBgFromSettingsBtn")?.addEventListener("click", () => {
      document.getElementById("modalBackdrop")?.classList.add("hidden");
      this.open();
    });

    // Close Modal
    this.closeBtn?.addEventListener("click", () => this.close());
    this.modal?.addEventListener("click", (e) => {
      if (e.target === this.modal) this.close();
    });

    // Tabs switching
    this.tabBtns?.forEach(btn => {
      btn.addEventListener("click", () => {
        this.tabBtns.forEach((item) => {
          item.classList.remove("active");
          item.setAttribute("aria-selected", "false");
        });
        btn.classList.add("active");
        btn.setAttribute("aria-selected", "true");
        const tab = btn.dataset.tab;
        Object.keys(this.tabPanes).forEach(key => {
          this.tabPanes[key]?.classList.toggle("hidden", key !== tab);
        });
      });
    });

    // Preset selection
    this.presetCards?.forEach(card => {
      const selectPreset = () => {
        this.presetCards.forEach(c => c.classList.remove("active"));
        card.classList.add("active");
        this.settings.type = "preset";
        this.settings.preset = card.dataset.preset;
        this.applySettings();
      };
      card.addEventListener("click", selectPreset);
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectPreset();
        }
      });
    });

    // File Upload trigger
    this.triggerUploadBtn?.addEventListener("click", () => this.fileInput?.click());
    this.fileInput?.addEventListener("change", (e) => this.handleCustomFileUpload(e));

    // Remove uploaded photo
    this.removeUploadedBtn?.addEventListener("click", () => {
      this.settings.customDataUrl = "";
      this.settings.type = "preset";
      this.settings.preset = "animated-stars";
      this.settings.starsOverlay = false;
      this.applySettings();
      showToast("تمت إزالة صورتك الخاصة والعودة للخلفية الافتراضية.");
    });

    // Apply URL
    this.applyUrlBtn?.addEventListener("click", () => {
      const url = this.urlInput?.value?.trim();
      if (!url) {
        showToast("يرجى إدخال رابط الصورة أولاً.");
        return;
      }
      this.settings.type = "url";
      this.settings.customUrl = url;
      this.applySettings();
      showToast("تم تطبيق رابط الصورة كخلفية!");
    });

    // Dim Slider
    this.dimSlider?.addEventListener("input", () => {
      this.settings.dim = parseInt(this.dimSlider.value, 10);
      if (this.dimLabel) this.dimLabel.textContent = `${this.settings.dim}%`;
      this.applySettings();
    });

    // Blur Slider
    this.blurSlider?.addEventListener("input", () => {
      this.settings.blur = parseInt(this.blurSlider.value, 10);
      if (this.blurLabel) this.blurLabel.textContent = `${this.settings.blur}px`;
      this.applySettings();
    });

    // Stars Overlay toggle
    this.starsOverlayToggle?.addEventListener("change", () => {
      this.settings.starsOverlay = this.starsOverlayToggle.checked;
      this.applySettings();
    });

    // Stars Density Slider
    this.starsDensitySlider?.addEventListener("input", () => {
      this.settings.starsDensity = parseInt(this.starsDensitySlider.value, 10);
      const labels = { 1: "خفيفة", 2: "متوسطة", 3: "عالية ومكثفة" };
      if (this.starsDensityLabel) {
        this.starsDensityLabel.textContent = labels[this.settings.starsDensity] || "عالية";
      }
      this.applySettings();
    });

    // Save and Reset Buttons
    this.saveBtn?.addEventListener("click", () => {
      this.saveSettings();
      this.close();
    });

    this.resetBtn?.addEventListener("click", () => {
      this.settings = {
        type: "preset",
        preset: "animated-stars",
        customDataUrl: "",
        customUrl: "",
        dim: 24,
        blur: 0,
        starsOverlay: true,
        starsDensity: 2
      };
      this.saveSettings();
      this.applySettings();
      showToast("تمت استعادة الخلفية الهادئة الافتراضية.");
    });
  }

  async handleCustomFileUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showToast("الملف المختار ليس صورة صالحة.");
      return;
    }

    showToast("جاري معالجة وضغط الصورة للخلفية...");

    try {
      const compressedDataUrl = await this.compressBackgroundImage(file);
      this.settings.type = "upload";
      this.settings.customDataUrl = compressedDataUrl;
      this.applySettings();
      showToast("تم تعيين صورتك المخصصة بنجاح!");
    } catch (err) {
      console.warn("Background compression error:", err);
      showToast("تعذر تحميل الصورة، يرجى اختيار صورة أخرى.");
    }
  }

  compressBackgroundImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1920;
          let w = img.width;
          let h = img.height;

          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }

          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.82));
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  open() {
    this.syncUIControls();
    this.previouslyFocused = document.activeElement;
    this.modal?.classList.remove("hidden");
    requestAnimationFrame(() => this.closeBtn?.focus());
  }

  close() {
    this.modal?.classList.add("hidden");
    if (this.previouslyFocused instanceof HTMLElement) this.previouslyFocused.focus();
  }
}


/* =========================================================
   5. DOM ELEMENTS CACHE
   ========================================================= */
let chat, welcome, input, sendButton;
let plusButton, plusMenu;
let documentInput, imageInput;
let addImageButton, analyzeDocumentButton, imageEditButton;
let imagePreviewContainer, imagePreview, imageFileName, imageModeLabel, attachmentSize, removeImage;
let imageSelectionVersion = 0;
let historyList, newChat;
let settingsBtn, modalBackdrop, modalClose;
let themeSelect, modelSelect, modelName, floatBubbleToggle;
let toast, sidebar, openSidebar, closeSidebar, sidebarBackdrop;
let exportChatBtn, clearChatBtn, clearAllHistoryBtn;
let scrollBottomBtn;
let modeWheel, modeInterface, modeInterfaceOrb, modeInterfaceTitle, modeInterfaceDescription, modeInterfaceSteps, modeInterfaceClear;
let developerCardBtn, developerModalBackdrop, devModalClose;
let dedicationTrigger, dedicationModalBackdrop, dedicationModalClose;
let dedicationGate, dedicationGateClose, dedicationLetter, dedicationPasswordForm;
let dedicationPassword, dedicationPasswordError, dedicationPasswordToggle;
let dedicationTitle, dedicationMessageContent, dedicationLetterEyebrow, dedicationGateTitle, dedicationGateHint, dedicationGateEyebrow;
let soulVaultTrigger;
let activeDedicationVault = "family";
let cancelDedicationHold = () => {};
const DEDICATION_HOLD_DURATION_MS = 900;
// The letter ships as an AES-256-GCM payload next to the site. Nothing is
// asked from a server: the browser derives the key from the family code and
// decrypts the file locally, so a static host is enough.
const DEDICATION_PAYLOAD_URL = "/dedication-letter.enc.json";
const SOUL_DEDICATION_PAYLOAD_URL = "/soul-dedication.enc.json";
const DEDICATION_ATTEMPTS_KEY = "tmd_dedication_attempts";
const DEDICATION_MAX_FAILURES = 5;
const DEDICATION_LOCK_MS = 60 * 1000;


/* =========================================================
   6. APPLICATION INITIALIZATION
   ---------------------------------------------------------
   Boot is split into isolated steps and is never allowed to die halfway:
   a single failing feature (canvas, storage, background art…) used to abort
   everything after it, which left the page alive but completely frozen —
   no typing, no clicks, no reaction at all.
   ========================================================= */
let appBooted = false;

function hideLampIntro() {
  const intro = document.getElementById("lightExperience");
  if (intro) {
    intro.hidden = true;
    intro.classList.add("hidden");
  }
  if (document.body) document.body.classList.remove("lamp-intro-open");
}

function releaseWelcomeOverlay() {
  hideLampIntro();
  const countdown = document.getElementById("countdownExperience");
  if (countdown) countdown.hidden = true;
  try { window.AsoCountdown2027?.cancel?.(); } catch (_) { /* The prologue may not have loaded yet. */ }
  const app = document.getElementById("appContainer");
  if (app) {
    app.inert = false;
    app.removeAttribute("aria-hidden");
  }
  if (document.body) document.body.classList.remove("lamp-intro-open", "countdown-open");
}

function beginCountdownPrologue() {
  hideLampIntro();
  const countdown = window.AsoCountdown2027;
  if (!countdown || typeof countdown.start !== "function") {
    releaseWelcomeOverlay();
    return;
  }
  let started = false;
  try {
    started = countdown.start({ onFinish: releaseWelcomeOverlay });
  } catch (error) {
    console.error("ASO 2027 prologue failed to start:", error);
    started = false;
  }
  if (started === false && !(typeof countdown.isRunning === "function" && countdown.isRunning())) {
    releaseWelcomeOverlay();
  }
}

function bootApp() {
  if (appBooted) return;
  appBooted = true;
  window.__TMD_APP_BOOTED__ = true;

  const step = (label, run) => {
    try {
      run();
    } catch (error) {
      console.error(`ASO boot step "${label}" failed:`, error);
    }
  };

  // The welcome screen must never trap the user behind an inert page.
  step("welcome", () => {
    try {
      setupLampEntrance();
    } catch (error) {
      releaseWelcomeOverlay();
      throw error;
    }
  });
  step("elements", cacheElements);
  step("countdown-replay", setupCountdownReplay);

  step("theme-model", () => {
    if (state.model === MODELS.minimax && !hasTmdPro()) {
      state.model = MODELS.smart;
      safeSetItem(STORAGE_KEYS.model, state.model);
    }
    applyTheme();
    updateModelUI();
    updateTmdDailyMissionUI();
  });

  // Interaction first: the user must be able to type and click even if a
  // decorative layer below fails to initialise.
  step("events", bindEvents);
  step("dedication", setupDedicationLetter);
  step("history", renderHistory);
  step("messages", renderMessages);
  step("textarea", setupTextarea);
  step("mode-wheel", setupModeWheel);
  step("skills", updateSkillChip);
  step("scroll-bottom", setupScrollBottom);
  step("viewport", setupVisualViewportFix);
  step("floating-bubble", syncFloatingBubbleToggle);
  step("composer", updateComposerState);

  // Visual layers last, so canvas/background trouble can never block the UI.
  step("background", () => {
    const starfield = new StarfieldEngine("starsCanvas");
    const bgManager = new UserBackgroundManager(starfield);
    window.TMD_BgManager = bgManager;
  });

  // Interface is wired and interactive: tell the light inline loader to finish.
  if (typeof window.__tmdBootProgress === "function") {
    try { window.__tmdBootProgress(100, true); } catch (_) { /* Optional loader. */ }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootApp, { once: true });
  // Last-resort guard: DOMContentLoaded waits on every deferred/external tag,
  // so a hanging CDN must not freeze the interface for ever.
  window.setTimeout(bootApp, 1500);
} else {
  bootApp();
}

function cacheElements() {
  chat = document.getElementById("chat");
  welcome = document.getElementById("welcome");
  input = document.getElementById("input");
  sendButton = document.getElementById("send");

  plusButton = document.getElementById("plusButton");
  plusMenu = document.getElementById("plusMenu");

  documentInput = document.getElementById("documentInput");
  imageInput = document.getElementById("imageInput");

  addImageButton = document.getElementById("addImageButton");
  analyzeDocumentButton = document.getElementById("analyzeDocumentButton");
  imageEditButton = document.getElementById("imageEditButton");

  imagePreviewContainer = document.getElementById("imagePreviewContainer");
  imagePreview = document.getElementById("imagePreview");
  imageFileName = document.getElementById("imageFileName");
  imageModeLabel = document.getElementById("imageModeLabel");
  attachmentSize = document.getElementById("attachmentSize");
  removeImage = document.getElementById("removeImage");

  historyList = document.getElementById("history");
  newChat = document.getElementById("newChat");

  settingsBtn = document.getElementById("settingsBtn");
  modalBackdrop = document.getElementById("modalBackdrop");
  modalClose = document.getElementById("modalClose");

  themeSelect = document.getElementById("themeSelect");
  modelSelect = document.getElementById("modelSelect");
  modelName = document.getElementById("modelName");
  floatBubbleToggle = document.getElementById("floatBubbleToggle");

  toast = document.getElementById("toast");
  sidebar = document.getElementById("sidebar");
  sidebarBackdrop = document.getElementById("sidebarBackdrop");
  openSidebar = document.getElementById("openSidebar");
  closeSidebar = document.getElementById("closeSidebar");

  exportChatBtn = document.getElementById("exportChatBtn");
  clearChatBtn = document.getElementById("clearChatBtn");
  clearAllHistoryBtn = document.getElementById("clearAllHistoryBtn");
  scrollBottomBtn = document.getElementById("scrollBottomBtn");

  modeWheel = document.getElementById("modeWheel");
  modeInterface = document.getElementById("modeInterface");
  modeInterfaceOrb = document.getElementById("modeInterfaceOrb");
  modeInterfaceTitle = document.getElementById("modeInterfaceTitle");
  modeInterfaceDescription = document.getElementById("modeInterfaceDescription");
  modeInterfaceSteps = document.getElementById("modeInterfaceSteps");
  modeInterfaceClear = document.getElementById("modeInterfaceClear");

  developerCardBtn = document.getElementById("developerCardBtn");
  developerModalBackdrop = document.getElementById("developerModalBackdrop");
  devModalClose = document.getElementById("devModalClose");
  dedicationTrigger = document.getElementById("dedicationTrigger");
  dedicationModalBackdrop = document.getElementById("dedicationModalBackdrop");
  dedicationModalClose = document.getElementById("dedicationModalClose");
  dedicationGate = document.getElementById("dedicationGate");
  dedicationGateClose = document.getElementById("dedicationGateClose");
  dedicationLetter = document.getElementById("dedicationLetter");
  dedicationPasswordForm = document.getElementById("dedicationPasswordForm");
  dedicationPassword = document.getElementById("dedicationPassword");
  dedicationPasswordError = document.getElementById("dedicationPasswordError");
  dedicationPasswordToggle = document.getElementById("dedicationPasswordToggle");
  dedicationTitle = document.getElementById("dedicationTitle");
  dedicationMessageContent = document.getElementById("dedicationMessage");
  dedicationLetterEyebrow = document.getElementById("dedicationLetterEyebrow");
  dedicationGateTitle = document.getElementById("dedicationGateTitle");
  dedicationGateHint = document.getElementById("dedicationGateHint");
  dedicationGateEyebrow = document.querySelector("#dedicationGate .dedication-eyebrow");
  soulVaultTrigger = document.getElementById("soulVaultTrigger");
}


/* =========================================================
   6A. التحميل الكسول لمركز المهارات (تخفيف الإقلاع)
   كتالوج المهارات (skills-catalog.js) وواجهة مركز المهارات
   (skills-hub.js) يُحمَّلان عند أول حاجة فقط: فتح المركز،
   أو وجود مهارة نشطة/شارة مهارة في رسائل محفوظة.
   ========================================================= */
let skillsHubLoadPromise = null;
let skillsWarmStarted = false;

function loadScriptOnce(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(false);
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

function ensureSkillsHub() {
  if (typeof window !== "undefined" && window.AsoSkillsHub && window.AsoSkills) {
    return Promise.resolve(true);
  }
  if (skillsHubLoadPromise) return skillsHubLoadPromise;

  const config = (typeof window !== "undefined" && window.AsoLazySkills) || {};
  skillsHubLoadPromise = loadScriptOnce(config.catalog)
    .then((ok) => (ok ? loadScriptOnce(config.hub) : false))
    .then((ok) => {
      if (!ok) skillsHubLoadPromise = null;
      return ok;
    });
  return skillsHubLoadPromise;
}

/* تحميل دافئ مرة واحدة لإظهار شارات المهارات والشريحة النشطة */
function warmSkillsOnce() {
  if (skillsWarmStarted) return;
  skillsWarmStarted = true;
  ensureSkillsHub().then((ok) => {
    if (!ok) {
      skillsWarmStarted = false;
      return;
    }
    updateSkillChip();
    renderMessages();
  });
}


/* =========================================================
   6B. التحميل الكسول للاستوديوهات الثقيلة (تخفيف الإقلاع)
   ممحاة الصور وفيديو Seedance لا يُحمَّلان إلا عند أول فتح
   لأي زر يحمل data-open-eraser-studio / data-open-seedance-studio.
   ========================================================= */
const studioLoadPromises = {};

function loadStudioScript(key) {
  const src = (typeof window !== "undefined" && window.AsoLazyStudios && window.AsoLazyStudios[key]) || "";
  if (!src) return Promise.resolve(false);
  if (studioLoadPromises[key]) return studioLoadPromises[key];

  studioLoadPromises[key] = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      studioLoadPromises[key] = null;
      showToast("تعذر تحميل الاستوديو — أعد المحاولة.", "error");
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return studioLoadPromises[key];
}

function bindLazyStudioTriggers() {
  const entries = [
    { key: "eraser", selector: "[data-open-eraser-studio]" },
    { key: "seedance", selector: "[data-open-seedance-studio]" }
  ];

  for (const entry of entries) {
    document.addEventListener("click", (event) => {
      const target = event.target;
      const button = target && typeof target.closest === "function"
        ? target.closest(entry.selector)
        : null;
      if (!button) return;

      // الاستوديو محمَّل مسبقًا؟ معالجه النقرة بنفسه، لا نتدخل.
      if (document.documentElement.dataset["asoStudio_" + entry.key] === "ready") return;
      if (button.dataset.asoStudioLoading === "1") return;

      button.dataset.asoStudioLoading = "1";
      loadStudioScript(entry.key).then((ok) => {
        delete button.dataset.asoStudioLoading;
        if (!ok) return;
        document.documentElement.dataset["asoStudio_" + entry.key] = "ready";
        // أعد إطلاق النقرة: الاستوديو يملك الآن معالجًا للزر فيفتح فورًا.
        button.click();
      });
    });
  }
}


/* =========================================================
   7. EVENTS BINDING
   ========================================================= */
function bindEvents() {
  // تحميل الاستوديوهات عند الطلب
  bindLazyStudioTriggers();

  // مركز المهارات: يُحمَّل عند أول فتح ثم تُفتح النافذة مباشرة
  document.addEventListener("click", (event) => {
    const target = event.target;
    const trigger = target && typeof target.closest === "function"
      ? target.closest("[data-open-skills-hub], #openSkillsHubBtn")
      : null;
    if (!trigger) return;
    if (window.AsoSkillsHub) return; // محمَّل — معالجه يفتح النافذة
    if (document.documentElement.dataset.asoSkillsHub === "loading") return;

    document.documentElement.dataset.asoSkillsHub = "loading";
    ensureSkillsHub().then((ok) => {
      delete document.documentElement.dataset.asoSkillsHub;
      if (!ok) {
        showToast("تعذر تحميل مركز المهارات — أعد المحاولة.", "error");
        return;
      }
      window.AsoSkillsHub?.open?.();
    });
  });

  // Send Message
  sendButton?.addEventListener("click", sendMessage);

  // زر بحث الإنترنت (Web Search Toggle)
  const webSearchToggle = document.getElementById("webSearchToggle");
  const updateWebSearchToggle = () => {
    if (!webSearchToggle) return;
    webSearchToggle.classList.toggle("is-on", state.webSearch === true);
    webSearchToggle.setAttribute("aria-pressed", state.webSearch === true ? "true" : "false");
  };
  updateWebSearchToggle();
  webSearchToggle?.addEventListener("click", () => {
    state.webSearch = !state.webSearch;
    safeSetItem(STORAGE_KEYS.webSearch, state.webSearch ? "1" : "0");
    updateWebSearchToggle();
    showToast(
      state.webSearch
        ? "تم تفعيل بحث الإنترنت — سيبحث ASO في الويب قبل الإجابة ويعطيك المصادر."
        : "تم إيقاف بحث الإنترنت."
    );
  });

  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Global Keyboard Shortcuts (Ctrl+K: New Chat, Esc: Close Modals)
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      createNewChat();
    }
    if (e.key === "Escape") {
      if (dedicationModalBackdrop && !dedicationModalBackdrop.classList.contains("hidden")) {
        closeDedicationLetter();
      } else {
        closeAllModals();
      }
    }
  });

  // مهارات ASO: مزامنة المهارة النشطة مع الواجهة عند اختيارها من نافذة المهارات
  document.addEventListener("aso:skill-applied", (event) => {
    const id = normalizeSkillId(event?.detail?.id);
    state.skill = id;
    if (id) safeSetItem(STORAGE_KEYS.skill, id);
    else safeRemoveItem(STORAGE_KEYS.skill);
    updateSkillChip();
    if (id && !event?.detail?.silent) {
      const skill = activeSkill();
      if (skill) showToast(`مهارة «${skill.title}» جاهزة — اكتب طلبك وسيعمل ASO عليها.`, "info");
    }
  });

  // Plus Menu
  plusButton?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    togglePlusMenu();
  });

  document.addEventListener("click", (e) => {
    if (plusMenu && !plusMenu.contains(e.target) && e.target !== plusButton) {
      closePlusMenu();
    }
  });

  // Attachments Handlers
  addImageButton?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    state.imageMode = "analyze";
    closePlusMenu();
    if (imageInput) {
      imageInput.value = "";
      imageInput.click();
    }
  });

  imageEditButton?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    state.imageMode = "edit";
    closePlusMenu();
    if (imageInput) {
      imageInput.value = "";
      imageInput.click();
    }
  });

  imageInput?.addEventListener("change", handleImageSelection);

  analyzeDocumentButton?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closePlusMenu();
    if (documentInput) {
      documentInput.value = "";
      documentInput.click();
    }
  });

  documentInput?.addEventListener("change", handleDocumentSelection);

  removeImage?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    resetAttachment();
  });

  // New Chat
  newChat?.addEventListener("click", createNewChat);

  // Clear & Export Chat
  clearChatBtn?.addEventListener("click", clearCurrentChat);
  exportChatBtn?.addEventListener("click", exportCurrentChat);
  clearAllHistoryBtn?.addEventListener("click", clearAllConversations);

  // تثبيت المساعد العائم فوق كل التطبيقات (زر الشريط العلوي + الإعدادات + التلميح السريع)
  const pinFloatingAssistant = () => {
    if (state.floatingBubbleEnabled === false) {
      showToast("فعّل خيار «إظهار فقاعة ASO (آسو الأذرع الأخطبوطية)» من الإعدادات أولًا.");
      return;
    }
    const api = window.__tmdFloatingAssistant;
    if (api && typeof api.pin === "function") {
      api.pin();
      showToast("جارٍ تثبيت المساعد فوق التطبيقات…", "info");
    } else {
      showToast("المساعد العائم لم يجهز بعد، جرّب بعد لحظات.");
    }
  };
  document.getElementById("pinAssistantBtn")?.addEventListener("click", pinFloatingAssistant);
  document.getElementById("pinQuickHint")?.addEventListener("click", pinFloatingAssistant);
  [document.getElementById("pinQuickHint"), document.getElementById("bgQuickHint")].forEach((node) => {
    node?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        node.click();
      }
    });
  });
  document.getElementById("pinFromSettingsBtn")?.addEventListener("click", () => {
    modalBackdrop?.classList.add("hidden");
    pinFloatingAssistant();
  });

  // Responsive Sidebar Drawer
  const setSidebarOpen = (isOpen) => {
    const compact = window.matchMedia("(max-width: 1024px)").matches;
    sidebar?.classList.toggle("open", Boolean(isOpen));
    sidebarBackdrop?.classList.toggle("show", Boolean(isOpen));
    openSidebar?.setAttribute("aria-expanded", isOpen ? "true" : "false");
    if (sidebar) {
      sidebar.setAttribute("aria-hidden", compact && !isOpen ? "true" : "false");
      sidebar.inert = compact && !isOpen;
    }
  };
  openSidebar?.setAttribute("aria-controls", "sidebar");
  openSidebar?.addEventListener("click", () => setSidebarOpen(true));

  const closeSidebarFn = () => setSidebarOpen(false);
  closeSidebar?.addEventListener("click", closeSidebarFn);
  sidebarBackdrop?.addEventListener("click", closeSidebarFn);
  window.addEventListener("resize", () => setSidebarOpen(sidebar?.classList.contains("open") || false));
  setSidebarOpen(false);

  // Settings Modal
  settingsBtn?.addEventListener("click", openSettings);
  modalClose?.addEventListener("click", closeSettings);
  modalBackdrop?.addEventListener("click", (e) => {
    if (e.target === modalBackdrop) closeSettings();
  });

  // Developer Profile Modal
  const openDeveloperModal = () => developerModalBackdrop?.classList.remove("hidden");
  developerCardBtn?.addEventListener("click", openDeveloperModal);
  developerCardBtn?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openDeveloperModal();
    }
  });
  devModalClose?.addEventListener("click", () => {
    developerModalBackdrop?.classList.add("hidden");
  });
  developerModalBackdrop?.addEventListener("click", (e) => {
    if (e.target === developerModalBackdrop) developerModalBackdrop.classList.add("hidden");
  });

  // Theme Sync & Toggles
  themeSelect?.addEventListener("change", () => {
    state.theme = themeSelect.value === "light" ? "light" : "dark";
    safeSetItem(STORAGE_KEYS.theme, state.theme);
    applyTheme();
  });

  floatBubbleToggle?.addEventListener("change", () => {
    setFloatingBubbleEnabled(Boolean(floatBubbleToggle.checked));
  });

  const toggleTheme = () => {
    state.theme = state.theme === "light" ? "dark" : "light";
    safeSetItem(STORAGE_KEYS.theme, state.theme);
    applyTheme();
    showToast(state.theme === "light" ? "تم التبديل للمظهر الفاتح" : "تم التبديل للمظهر الداكن");
  };

  document.getElementById("themeTop")?.addEventListener("click", toggleTheme);
  document.getElementById("themeTopDesktop")?.addEventListener("click", toggleTheme);

  // Model Selector — MiniMax/M3 هو جزء من اشتراك Aso Pro المدفوع فقط.
  const selectModel = (value) => {
    const candidate = VALID_MODELS.has(value) ? value : MODELS.smart;
    if (candidate === MODELS.minimax && !hasTmdPro()) {
      state.model = MODELS.smart;
      safeSetItem(STORAGE_KEYS.model, state.model);
      updateModelUI();
      showToast("Aso Max مع MiniMax M3 يتطلب كود اشتراك Aso Pro صالح.");
      openProCodeModal();
      return false;
    }
    state.model = candidate;
    safeSetItem(STORAGE_KEYS.model, state.model);
    updateModelUI();
    return true;
  };

  modelSelect?.addEventListener("change", () => selectModel(modelSelect.value));

  const settingsModel = document.getElementById("modelSelectSettings");
  settingsModel?.addEventListener("change", () => selectModel(settingsModel.value));

  // مهمة اليوم ليست رصيدًا مجانيًا: هي تحدٍّ مستقل للنسخة المدفوعة فقط.
  document.getElementById("dailyMissionButton")?.addEventListener("click", () => {
    if (!hasTmdPro()) {
      showToast("مهمة اليوم وAso Max يتطلبان كود اشتراك Aso Pro صالح.");
      openProCodeModal();
      updateTmdDailyMissionUI();
      return;
    }
    const mission = getTmdDailyMission();
    const progress = readTmdDailyMissionState();
    if (progress.completed) {
      showToast("أكملت مهمة اليوم بالفعل. يعود تحدٍّ جديد غدًا.");
      return;
    }
    state.model = MODELS.minimax;
    safeSetItem(STORAGE_KEYS.model, state.model);
    updateModelUI();
    if (!input) return;
    input.value = mission.prompt;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 180) + "px";
    input.dataset.tmdDailyMission = mission.day;
    input.focus();
    updateComposerState();
    showToast("تم تجهيز مهمة اليوم في Aso Max. أرسلها للبدء.");
  });

  window.addEventListener("storage", (event) => {
    if (event.key === TMD_PLAN_KEY || event.key === TMD_DAILY_MISSION_KEY) {
      updateTmdDailyMissionUI();
      if (!hasTmdPro() && state.model === MODELS.minimax) {
        state.model = MODELS.smart;
        safeSetItem(STORAGE_KEYS.model, state.model);
        updateModelUI();
      }
    }
  });

  // Welcome Cards Click to Prompt
  document.querySelectorAll(".welcome-card[data-prompt]").forEach(card => {
    card.addEventListener("click", () => {
      if (!input) return;
      input.value = card.dataset.prompt;
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 180) + "px";
      input.focus();
      updateComposerState();
    });
  });
}

function closeAllModals() {
  cancelDedicationHold();
  modalBackdrop?.classList.add("hidden");
  developerModalBackdrop?.classList.add("hidden");
  dedicationModalBackdrop?.classList.add("hidden");
  window.TMD_BgManager?.close();
  closePlusMenu();
}


/* =========================================================
   8. TEXTAREA & SCROLL CONTROLS
   ========================================================= */
function setupTextarea() {
  if (!input) return;
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 180) + "px";
    updateComposerState();
  });
}


function setupModeWheel() {
  state.aiMode = normalizeAiMode(state.aiMode);
  modeWheel?.querySelectorAll(".mode-node[data-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      const mode = normalizeAiMode(button.dataset.mode);
      if (!mode) return;
      setAiMode(mode);
    });
  });

  modeInterfaceClear?.addEventListener("click", () => {
    state.aiMode = "";
    safeRemoveItem(STORAGE_KEYS.aiMode);
    updateModeWheel();
    showToast("تم إلغاء الوضع الذكي والعودة للمحادثة العادية.", "info");
  });

  updateModeWheel();
}

function setAiMode(mode) {
  const next = normalizeAiMode(mode);
  if (!next) return;
  state.aiMode = next;
  safeSetItem(STORAGE_KEYS.aiMode, next);

  updateModeWheel();
  showToast(`${AI_MODES[next].title} جاهز — اكتب طلبك الآن.`, "info");
}

/* شريحة المهارة النشطة فوق حقل الإدخال — تظهر فقط عند وجود مهارة مفعّلة */
function updateSkillChip() {
  const slot = document.getElementById("activeSkillSlot");
  const skill = activeSkill();
  if (!slot) return;
  if (!skill) {
    // مهارة محفوظة والكتالوج يُحمَّل عند الطلب — حمّله ثم أعد العرض.
    if (state.skill && !getSkillsCatalog()) {
      warmSkillsOnce();
    }
    slot.hidden = true;
    slot.innerHTML = "";
    return;
  }
  slot.hidden = false;
  slot.innerHTML = `
    <span class="active-skill-chip">
      <span class="active-skill-chip__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${skill.icon}"/></svg></span>
      <span class="active-skill-chip__text"><small>المهارة النشطة</small><strong>${escapeHTML(skill.title)}</strong></span>
      <button class="active-skill-chip__clear" type="button" aria-label="إلغاء المهارة النشطة" title="إلغاء المهارة">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </span>`;
  slot.querySelector(".active-skill-chip__clear")?.addEventListener("click", () => {
    state.skill = "";
    safeRemoveItem(STORAGE_KEYS.skill);
    window.AsoSkillsHub?.clearActiveSkill?.();
    updateSkillChip();
    showToast("أُلغيت المهارة النشطة — عاد ASO للمحادثة العادية.", "info");
  });
}

function cloneAiModeIcon(mode) {
  const source = modeWheel?.querySelector(`.mode-node[data-mode="${mode}"] .mode-node__icon svg`);
  if (source) return source.cloneNode(true);
  const fallback = document.createElement("span");
  fallback.innerHTML = UI_ICONS.sparkles;
  return fallback.firstElementChild;
}

function updateModeWheel() {
  const activeMode = normalizeAiMode(state.aiMode);
  const activeConfig = activeMode ? AI_MODES[activeMode] : null;

  modeWheel?.querySelectorAll(".mode-node[data-mode]").forEach((button) => {
    const selected = button.dataset.mode === activeMode;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  });

  if (input) {
    // On a phone «تحدث مع آسو» leaves room for a short hint only.
    input.placeholder = window.matchMedia("(max-width: 640px)").matches
      ? "اكتب رسالتك…"
      : activeConfig?.placeholder || "اكتب رسالتك وأطلق شرارة الفكرة...";
  }

  if (!modeInterface) return;
  modeInterface.classList.toggle("hidden", !activeConfig);

  if (!activeConfig) return;
  if (modeInterfaceOrb) modeInterfaceOrb.replaceChildren(cloneAiModeIcon(activeMode));
  if (modeInterfaceTitle) modeInterfaceTitle.textContent = activeConfig.title;
  if (modeInterfaceDescription) modeInterfaceDescription.textContent = activeConfig.description;
  if (modeInterfaceSteps) {
    modeInterfaceSteps.innerHTML = activeConfig.steps
      .map((step) => `<span>${escapeHTML(step)}</span>`)
      .join("");
  }
}

function setupScrollBottom() {
  if (!chat || !scrollBottomBtn) return;
  chat.addEventListener("scroll", () => {
    const distFromBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight;
    if (distFromBottom > 160) {
      scrollBottomBtn.classList.remove("hidden");
    } else {
      scrollBottomBtn.classList.add("hidden");
    }
  });

  scrollBottomBtn.addEventListener("click", () => {
    chat.scrollTo({ top: chat.scrollHeight, behavior: "smooth" });
  });
}

function setupVisualViewportFix() {
  if (!window.visualViewport || !document.documentElement) return;
  const isIOSLike = /iP(hone|ad|od)/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIOSLike) return;

  const update = () => {
    const viewport = window.visualViewport;
    const focused = document.activeElement === input;
    const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    document.documentElement.style.setProperty("--keyboard-inset", focused && inset > 60 ? `${Math.round(inset)}px` : "0px");
    document.body.classList.toggle("keyboard-adjust", focused && inset > 60);
  };

  window.visualViewport.addEventListener("resize", update);
  window.visualViewport.addEventListener("scroll", update);
  input?.addEventListener("focus", update);
  input?.addEventListener("blur", () => {
    document.documentElement.style.setProperty("--keyboard-inset", "0px");
    document.body.classList.remove("keyboard-adjust");
  });
  update();
}

function updateComposerState() {
  if (!sendButton) return;
  const hasText = Boolean(input?.value?.trim());
  const hasAttachment = Boolean(state.selectedImage || state.selectedDocument);
  // With nothing to send, «تحدث مع آسو» opens to its full width (voice-chat.css).
  sendButton.parentElement?.classList.toggle("is-empty", !state.busy && !hasText && !hasAttachment);
  if (state.busy) {
    sendButton.disabled = false;
    return;
  }
  sendButton.disabled = !(hasText || hasAttachment);
}

function syncFloatingBubbleToggle() {
  if (floatBubbleToggle) {
    floatBubbleToggle.checked = state.floatingBubbleEnabled !== false;
  }
}

function setFloatingBubbleEnabled(enabled) {
  state.floatingBubbleEnabled = Boolean(enabled);
  safeSetItem(STORAGE_KEYS.floatingBubble, state.floatingBubbleEnabled ? "1" : "0");
  syncFloatingBubbleToggle();

  const api = window.__tmdFloatingAssistant;
  if (api && typeof api.setEnabled === "function") {
    api.setEnabled(state.floatingBubbleEnabled);
  } else {
    window.dispatchEvent(new CustomEvent("tmd-floating-enabled-change", {
      detail: { enabled: state.floatingBubbleEnabled }
    }));
  }

  showToast(state.floatingBubbleEnabled
    ? "تم إظهار فقاعة ASO (آسو الأذرع الأخطبوطية)."
    : "تم إخفاء فقاعة ASO (آسو الأذرع الأخطبوطية). يمكنك إعادتها من الإعدادات.");
}


/* =========================================================
   9. THEME & MODEL UI
   ========================================================= */
function applyTheme() {
  state.theme = state.theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = state.theme;
  document.body.dataset.theme = state.theme;
  if (themeSelect) themeSelect.value = state.theme;
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", state.theme === "light" ? "#F7F6F2" : "#0A0A0A");
  const themeIcon = state.theme === "light" ? UI_ICONS.moon : UI_ICONS.sun;
  document.querySelectorAll(".theme-icon, .theme-icon-indicator").forEach((node) => {
    node.innerHTML = themeIcon;
  });
  document.getElementById("themeTopDesktop")?.setAttribute("aria-label", state.theme === "light" ? "تفعيل المظهر الداكن" : "تفعيل المظهر الفاتح");
  document.getElementById("themeTop")?.setAttribute("aria-label", state.theme === "light" ? "تفعيل المظهر الداكن" : "تفعيل المظهر الفاتح");
}

function updateModelUI() {
  if (modelSelect) modelSelect.value = state.model;
  const settingsModel = document.getElementById("modelSelectSettings");
  if (settingsModel) settingsModel.value = state.model;
  if (!modelName) return;

  if (state.model === MODELS.vision) {
    modelName.textContent = "Aso the Visionary · خبير الصور";
  } else if (state.model === MODELS.minimax) {
    modelName.textContent = state.minimaxBillingBlocked
      ? "Aso the Developer · الرصيد منتهٍ — تحويل تلقائي إلى Groq"
      : "Aso the Developer · المطوّر";
  } else if (state.model === MODELS.fast) {
    modelName.textContent = "Aso the Swift · السريع";
  } else {
    modelName.textContent = "Aso the Researcher · الباحث";
  }
}


/* =========================================================
   10. PLUS MENU ACTIONS
   ========================================================= */
function togglePlusMenu() {
  if (!plusMenu) return;
  const isHidden = plusMenu.classList.contains("hidden");
  if (isHidden) {
    plusMenu.classList.remove("hidden");
    plusButton?.classList.add("active");
    plusButton?.setAttribute("aria-expanded", "true");
  } else {
    plusMenu.classList.add("hidden");
    plusButton?.classList.remove("active");
    plusButton?.setAttribute("aria-expanded", "false");
  }
}

function closePlusMenu() {
  plusMenu?.classList.add("hidden");
  plusButton?.classList.remove("active");
  plusButton?.setAttribute("aria-expanded", "false");
}


/* =========================================================
   11. IMAGE SELECTION & PREPARATION
   ========================================================= */
const ALLOWED_ANALYSIS_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
]);
const MAX_ANALYSIS_IMAGE_BYTES = 12 * 1024 * 1024;
const IMAGE_SCAN_PROMPT = [
  "حلل الصورة الحالية المرفقة فقط، ولا تعتمد على أي صورة سابقة في المحادثة.",
  "ركّز على التفاصيل المرئية المهمة: النصوص القابلة للقراءة، الأرقام، الوجوه أو الأشخاص دون تحديد هوية، العناصر الصغيرة، الألوان، المواضع والعلاقات بين العناصر.",
  "افحص المشهد من العام إلى الدقيق، وميّز بوضوح بين ما تراه فعلًا وما تستنتجه.",
  "إذا كان جزء من الصورة غير واضح أو النص صغيرًا، اذكر ذلك ولا تخمّن. رتّب النتيجة بعناوين قصيرة: المشهد، التفاصيل، النصوص، ثم ملاحظات الدقة."
].join(" ");

async function handleImageSelection(event) {
  const file = event.target.files?.[0];
  const selectionVersion = ++imageSelectionVersion;
  if (!file) return;

  const type = String(file.type || "").toLowerCase();
  if (!ALLOWED_ANALYSIS_IMAGE_TYPES.has(type)) {
    showToast("صيغة الصورة غير مدعومة. استخدم JPG أو PNG أو WEBP أو GIF.", "error");
    return;
  }
  if (Number(file.size) > MAX_ANALYSIS_IMAGE_BYTES) {
    showToast("حجم الصورة كبير جدًا. الحد الأقصى للتحليل هو 12MB.", "error");
    return;
  }

  try {
    showToast("جاري تجهيز الصورة مع الحفاظ على تفاصيلها...");
    const dataURL = await prepareImage(file);

    // اختيار جديد قد يبدأ قبل اكتمال ضغط اختيار سابق. لا تسمح للنتيجة
    // القديمة بأن تستبدل الصورة التي اختارها المستخدم أخيرًا.
    if (selectionVersion !== imageSelectionVersion) return;

    state.selectedImage = {
      id: `image-${Date.now()}-${selectionVersion}`,
      file,
      dataURL,
      name: file.name,
      type
    };
    state.selectedDocument = null;

    showImagePreview();
    updateImageMode();
    showToast("تم إرفاق الصورة — ماسح التفاصيل جاهز.");
  } catch (error) {
    if (selectionVersion !== imageSelectionVersion) return;
    console.warn("Image selection error:", error);
    showToast(error?.message || "تعذر قراءة الصورة.", "error");
  }
}

async function prepareImage(file) {
  const MAX_DATA_URL_CHARS = 2600000;
  const objectURL = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("تعذر فتح الصورة."));
      image.src = objectURL;
    });

    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    const pixels = naturalWidth * naturalHeight;
    if (!Number.isFinite(pixels) || naturalWidth < 1 || naturalHeight < 1 || pixels > 40_000_000) {
      throw new Error("أبعاد الصورة كبيرة جدًا للتحليل الآمن.");
    }

    // Validate dimensions before accepting the original bytes. This blocks a
    // highly-compressed image with unsafe dimensions from bypassing the scan.
    if (file.type !== "image/gif" && file.size <= 1600000) {
      const direct = await fileToDataURL(file);
      if (String(direct).length <= MAX_DATA_URL_CHARS) return direct;
    }

    // 2400px keeps small text readable while staying below the API payload cap.
    const maxSide = 2400;
    const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight));

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(naturalHeight * scale));

    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("تعذر تشغيل ماسح الصورة على هذا الجهاز.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let quality = 0.88;
    let dataURL = canvas.toDataURL("image/jpeg", quality);

    while (dataURL.length > MAX_DATA_URL_CHARS && quality > 0.45) {
      quality -= 0.07;
      dataURL = canvas.toDataURL("image/jpeg", quality);
    }

    if (dataURL.length > MAX_DATA_URL_CHARS) {
      throw new Error("تعذر ضغط الصورة إلى حجم آمن. أرسل صورة أصغر.");
    }
    return dataURL;
  } finally {
    URL.revokeObjectURL(objectURL);
  }
}

function showImagePreview() {
  if (!state.selectedImage) return;
  if (imagePreview) imagePreview.src = state.selectedImage.dataURL;
  if (imageFileName) imageFileName.textContent = state.selectedImage.name;
  if (attachmentSize) attachmentSize.textContent = formatFileSize(state.selectedImage.file?.size);
  if (imagePreviewContainer) imagePreviewContainer.classList.remove("hidden");
  updateComposerState();
}

function updateImageMode() {
  if (!imageModeLabel) return;
  imageModeLabel.textContent = state.imageMode === "edit"
    ? "تجهيز / تعديل الصورة"
    : "ماسح التفاصيل • نصوص وعناصر وتركيز";
}

function resetAttachment() {
  // Invalidate an image decode that is still in flight so it cannot reappear
  // after the user removed it or switched to another attachment.
  imageSelectionVersion += 1;
  state.selectedImage = null;
  state.selectedDocument = null;
  state.imageMode = "analyze";

  if (imageInput) imageInput.value = "";
  if (documentInput) documentInput.value = "";
  if (imagePreview) imagePreview.removeAttribute("src");
  if (attachmentSize) attachmentSize.textContent = "";
  if (imagePreviewContainer) imagePreviewContainer.classList.add("hidden");
  updateComposerState();
}


/* =========================================================
   12. DOCUMENT SELECTION & EXTRACTION
   ========================================================= */
async function handleDocumentSelection(event) {
  const file = event.target.files?.[0];
  const selectionVersion = ++imageSelectionVersion;
  if (!file) return;

  try {
    showToast("جاري قراءة واستخراج نص الملف...");
    const text = await readDocument(file);

    // A newer image/document selection owns the composer now.
    if (selectionVersion !== imageSelectionVersion) return;

    if (!text.trim()) {
      throw new Error("لم يتم العثور على محتوى نصي داخل الملف.");
    }

    state.selectedDocument = {
      file,
      name: file.name,
      type: file.type,
      text
    };
    state.selectedImage = null;

    if (imagePreviewContainer) imagePreviewContainer.classList.remove("hidden");
    if (imagePreview) imagePreview.removeAttribute("src");
    if (imageFileName) imageFileName.textContent = file.name;
    if (imageModeLabel) imageModeLabel.textContent = "مستند جاهز للتحليل";
    if (attachmentSize) attachmentSize.textContent = formatFileSize(file.size);

    showToast(`تم إرفاق المستند: ${file.name}`);

    if (input && !input.value.trim()) {
      input.value = "حلل هذا المستند واذكر أهم النقاط والاستنتاجات والمعلومات الأساسية فيه.";
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 180) + "px";
    }
    input?.focus();
    updateComposerState();
  } catch (error) {
    if (selectionVersion !== imageSelectionVersion) return;
    console.warn("Document error:", error);
    state.selectedDocument = null;
    showToast(error?.message || "تعذر قراءة الملف.", "error");
  }
}

/* The DOCX reader is optional third-party code. It is loaded on demand so a
   slow or blocked CDN can never hold up the page boot (it used to be a
   render/parse-blocking <script> in <head>). */
let mammothLoadPromise = null;

function loadMammothReader() {
  if (window.mammoth) return Promise.resolve(window.mammoth);
  if (mammothLoadPromise) return mammothLoadPromise;

  const SRC = "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js";

  mammothLoadPromise = new Promise((resolve, reject) => {
    let settled = false;
    let guard = null;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      if (guard) clearTimeout(guard);
      if (ok && window.mammoth) {
        resolve(window.mammoth);
      } else {
        mammothLoadPromise = null;
        reject(new Error("قارئ DOCX غير متوفر حالياً."));
      }
    };

    // Never hang a document read: give up if the CDN stays silent.
    guard = setTimeout(() => done(Boolean(window.mammoth)), 12000);

    // Reuse the page tag when it is already fetching; otherwise inject one.
    let script = document.querySelector('script[src="' + SRC + '"]');
    if (!script) {
      script = document.createElement("script");
      script.src = SRC;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", () => done(true), { once: true });
    script.addEventListener("error", () => done(false), { once: true });
  });

  return mammothLoadPromise;
}

async function readDocument(file) {
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("حجم الملف يجب ألا يتجاوز 15MB.");
  }

  const name = file.name.toLowerCase();

  // Text & Code files
  if (/\.(txt|md|csv|json|html|htm|css|js|jsx|ts|tsx|xml|log|yaml|yml|sql|py|java|cpp|c)$/i.test(name)) {
    return await file.text();
  }

  // DOCX files
  if (name.endsWith(".docx")) {
    if (!window.mammoth) {
      // The reader is optional and fetched on demand — never at page boot.
      try {
        await loadMammothReader();
      } catch {
        throw new Error("قارئ DOCX غير متوفر حالياً.");
      }
    }
    if (!window.mammoth) {
      throw new Error("قارئ DOCX غير متوفر حالياً.");
    }
    const result = await window.mammoth.extractRawText({
      arrayBuffer: await file.arrayBuffer()
    });
    return result.value || "";
  }

  // PDF files
  if (name.endsWith(".pdf")) {
    let pdfjs = window.pdfjsLib;
    if (!pdfjs) {
      try {
        pdfjs = await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.5.136/pdf.min.mjs");
      } catch {
        throw new Error("قارئ PDF غير متوفر.");
      }
    }

    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.5.136/pdf.worker.min.mjs";
    }

    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer())
    }).promise;

    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map(item => item.str || "").join(" ").trim();
      pages.push(`### الصفحة ${i}\n${text}`);
    }
    return pages.join("\n\n");
  }

  throw new Error("صيغة الملف غير مدعومة. استخدم PDF أو Word أو TXT أو ملفات الأكواد.");
}

function formatFileSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("تعذر قراءة الملف."));
    reader.readAsDataURL(file);
  });
}


/* =========================================================
   13. MESSAGE SENDING & SMART ROUTING
   ========================================================= */
/*
 * Translate HTTP errors into clear Arabic guidance
 * instead of showing a bare status code like "403".
 */
/*
 * Track the MiniMax billing state so the model selector can warn
 * the user that requests will be served by Groq automatically.
 */
function setMiniMaxBillingBlocked(blocked) {
  const next = Boolean(blocked);
  if (state.minimaxBillingBlocked === next) return;
  state.minimaxBillingBlocked = next;
  try {
    if (next) safeSetItem(STORAGE_KEYS.minimaxBilling, "1");
    else safeRemoveItem(STORAGE_KEYS.minimaxBilling);
  } catch (err) {
    console.warn("Failed to persist MiniMax billing state:", err);
  }
  updateModelUI();
}

function describeHttpError(status, requestedModel = state.model) {
  const usingMiniMax = requestedModel === MODELS.minimax;
  const provider = usingMiniMax ? "MiniMax" : "Groq";
  const keyName = usingMiniMax ? "MINIMAX_API_KEY" : "GROQ_API_KEY / GROQ_API_KEY2";

  switch (status) {
    case 401:
      return `خدمة ${provider} ترفض المفتاح (401). حدّث ${keyName} في إعدادات Vercel ثم أعد النشر.`;
    case 402:
      return `رصيد حساب MiniMax غير كافٍ (402 / insufficient balance). اشحن الرصيد من platform.minimax.io أو اختر أحد نماذج Groq من قائمة النماذج.`;
    case 403:
      return `تم رفض الوصول (403). مفتاح ${provider} لا يملك صلاحية النموذج المطلوب — تحقق من صلاحيات النموذج أو حدّث المفتاح في Vercel ثم أعد النشر.`;
    case 404:
      return `النموذج المطلوب غير موجود في خدمة ${provider} (404). اختر نموذجًا آخر من الإعدادات أو راجع إعدادات النموذج.`;
    case 413:
      return "حجم الرسالة أو المرفق كبير جدًا (413). جرّب مرفقًا أصغر.";
    case 429:
      return "تم تجاوز حدود الاستخدام مؤقتًا (429). انتظر دقيقة ثم أعد المحاولة.";
    case 500:
    case 502:
    case 503:
    case 504:
      return `الخادم واجه مشكلة مؤقتة (${status}). أعد المحاولة بعد لحظات.`;
    default:
      return `خطأ من الخادم: ${status}`;
  }
}


function getModeDirective(mode, variant = "") {
  const config = AI_MODES[mode];
  if (!config) return "";
  if (mode === "competition" && variant === "engineA") return config.engineA;
  if (mode === "competition" && variant === "engineB") return config.engineB;
  return config.directive;
}

function withModeInstruction(content, mode, variant = "") {
  const directive = getModeDirective(mode, variant);
  if (!directive) return content || "";
  const userContent = (content || "").trim() || "ابدأ بتطبيق هذا الوضع على طلبي الحالي.";
  return `${directive}\n\nطلب المستخدم:\n${userContent}`;
}

function applyDirectiveToLatestUser(messages, directive) {
  const cloned = Array.isArray(messages)
    ? messages.map((msg) => ({ ...msg }))
    : [];

  for (let i = cloned.length - 1; i >= 0; i--) {
    if (cloned[i]?.role === "user" && typeof cloned[i].content === "string") {
      cloned[i].content = `${directive}\n\nطلب المستخدم:\n${cloned[i].content.trim() || "ابدأ البحث الآن."}`;
      break;
    }
  }

  return cloned;
}

async function requestChatCompletion(model, messages, signal, options = {}) {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json"
    },
    body: JSON.stringify({
      model,
      messages,
      proCode: getProCode() || undefined,
      web: options.web === true ? true : undefined
    }),
    signal
  });

  let data = {};
  try {
    data = await response.json();
  } catch (jsonError) {
    if (response.ok) {
      throw new Error("تعذر قراءة رد الخادم، حاول مرة أخرى.");
    }
    data = {};
  }

  if (!response.ok) {
    const httpError = new Error(
      data?.error ||
      describeHttpError(response.status, model)
    );
    if (data?.notice && typeof data.notice.text === "string") {
      httpError.notice = data.notice.text;
    }
    if (data?.code === "MINIMAX_INSUFFICIENT_BALANCE") {
      setMiniMaxBillingBlocked(true);
    }
    if (data?.code === "PRO_CODE_REQUIRED" || data?.code === "PRO_CODE_INVALID") {
      clearProCode();
      if (state.model === MODELS.minimax) {
        state.model = MODELS.smart;
        safeSetItem(STORAGE_KEYS.model, state.model);
        updateModelUI();
      }
      window.setTimeout(() => openProCodeModal(), 150);
    }
    throw httpError;
  }

  if (!data?.ok) {
    throw new Error(data?.error || "لم يتم الحصول على رد.");
  }

  return data;
}

async function runCompetitionMode(apiMessages, signal) {
  const engineA = requestChatCompletion(
    MODELS.smart,
    applyDirectiveToLatestUser(apiMessages, getModeDirective("competition", "engineA")),
    signal
  );
  const engineB = requestChatCompletion(
    MODELS.fast,
    applyDirectiveToLatestUser(apiMessages, getModeDirective("competition", "engineB")),
    signal
  );

  const [first, second] = await Promise.allSettled([engineA, engineB]);

  if (first.status === "rejected" && second.status === "rejected") {
    throw first.reason || second.reason || new Error("تعذر تشغيل وضع المنافسة حالياً.");
  }

  const renderResult = (settled, label, modelLabel) => {
    if (settled.status === "fulfilled") {
      const reply = cleanAssistantReply(settled.value?.reply || "");
      return `### ${label} — ${modelLabel}\n${reply || "لم يرجع هذا المحرك نتيجة نصية واضحة."}`;
    }
    const reason = settled.reason?.message || "تعذر الحصول على نتيجة من هذا المحرك.";
    return `### ${label} — ${modelLabel}\n> ${reason}`;
  };

  const reply = [
    "## وضع المنافسة — نتيجتان مستقلتان",
    "قمت بتشغيل مسارين مختلفين للطلب نفسه. راجع النتيجتين واختر الأنسب لك من أزرار الاعتماد أسفل الرد.",
    renderResult(first, "النتيجة الأولى", "Aso Core"),
    renderResult(second, "النتيجة الثانية", "Aso Fast"),
    "### طريقة الاختيار",
    "- اختر **اعتماد النتيجة الأولى** إذا أردت الدقة والتنظيم المحافظ.\n- اختر **اعتماد النتيجة الثانية** إذا أردت زاوية مختلفة أو أسلوبًا أكثر سرعة.\n- أو اطلب **دمج الأفضل** للحصول على نسخة نهائية تجمع أقوى النقاط."
  ].join("\n\n");

  return {
    reply,
    model: "Aso Competition",
    provider: "groq"
  };
}


/**
 * A tiny, one-off gold sparkle burst from an element.
 * Purely decorative: skipped for reduced-motion users and when the element
 * has no measurable box (e.g. jsdom / hidden UI).
 */
/* Tiny one-off sparkle burst from an element (send-button joy). */
function spawnGreenSparkleBurst(origin) {
  if (!origin || !document.body) return;
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const rect = typeof origin.getBoundingClientRect === "function" ? origin.getBoundingClientRect() : null;
  if (!rect || (!rect.width && !rect.height)) return;

  const burst = document.createElement("div");
  burst.className = "green-sparkle-burst";
  burst.setAttribute("aria-hidden", "true");
  burst.style.left = (rect.left + rect.width / 2) + "px";
  burst.style.top = (rect.top + rect.height / 2) + "px";

  const total = 12;
  for (let i = 0; i < total; i++) {
    const spark = document.createElement("span");
    const angle = (Math.PI * 2 * i) / total + Math.random() * 0.4;
    const distance = 34 + Math.random() * 58;
    spark.style.setProperty("--spark-dx", (Math.cos(angle) * distance).toFixed(1) + "px");
    spark.style.setProperty("--spark-dy", (Math.sin(angle) * distance - 14).toFixed(1) + "px");
    spark.style.setProperty("--spark-size", (5 + Math.random() * 5).toFixed(1) + "px");
    burst.appendChild(spark);
  }

  document.body.appendChild(burst);
  window.setTimeout(() => burst.remove(), 900);
}

function spawnGoldSparkleBurst(origin) {
  if (!origin || !document.body) return;
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const rect = typeof origin.getBoundingClientRect === "function" ? origin.getBoundingClientRect() : null;
  if (!rect || (!rect.width && !rect.height)) return;

  const burst = document.createElement("div");
  burst.className = "gold-sparkle-burst";
  burst.setAttribute("aria-hidden", "true");
  burst.style.left = (rect.left + rect.width / 2) + "px";
  burst.style.top = (rect.top + rect.height / 2) + "px";

  const total = 12;
  for (let i = 0; i < total; i++) {
    const spark = document.createElement("span");
    const angle = (Math.PI * 2 * i) / total + Math.random() * 0.4;
    const distance = 34 + Math.random() * 58;
    spark.style.setProperty("--spark-dx", (Math.cos(angle) * distance).toFixed(1) + "px");
    spark.style.setProperty("--spark-dy", (Math.sin(angle) * distance - 14).toFixed(1) + "px");
    spark.style.setProperty("--spark-size", (5 + Math.random() * 5).toFixed(1) + "px");
    burst.appendChild(spark);
  }

  document.body.appendChild(burst);
  window.setTimeout(() => burst.remove(), 900);
}

async function sendMessage() {
  if (state.busy) {
    stopRequest();
    return;
  }

  const text = input?.value?.trim() || "";
  const activeAiMode = normalizeAiMode(state.aiMode);
  if (!text && !state.selectedImage && !state.selectedDocument) {
    return;
  }
  const isDailyMissionRequest = input?.dataset.tmdDailyMission === tmdTodayKey();

  // Small burst of green joy when the user sends a message.
  spawnGreenSparkleBurst(sendButton);

  // Small burst of gold joy when the user sends a message.
  spawnGoldSparkleBurst(sendButton);

  state.busy = true;
  state.controller = new AbortController();
  state.abortReason = "";
  const timeoutId = window.setTimeout(() => {
    state.abortReason = "timeout";
    state.controller?.abort();
  }, state.model === MODELS.minimax ? MINIMAX_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  setSendingState(true);

  // Build User Message
  const activeSkillId = normalizeSkillId(state.skill);
  // Snapshot the attachment before any UI cleanup. The request payload is
  // built from this exact message, never by searching an older image in the
  // conversation history.
  const attachedImage = state.selectedImage ? { ...state.selectedImage } : null;
  const attachedDoc = state.selectedDocument ? { ...state.selectedDocument } : null;
  const userMessage = {
    role: "user",
    content: text,
    mode: activeAiMode || undefined,
    skill: activeSkillId || undefined
  };

  if (attachedImage) {
    userMessage.image = attachedImage.dataURL;
    userMessage.imageName = attachedImage.name;
    userMessage.imageId = attachedImage.id;
  }

  if (attachedDoc) {
    userMessage.fileName = attachedDoc.name;
    userMessage.fileText = attachedDoc.text;
  }

  state.messages.push(userMessage);
  saveMessages();

  // عرض الرسالة بحركة دخول قصيرة وهادئة.
  renderMessages();

  if (input) {
    input.value = "";
    input.style.height = "auto";
    delete input.dataset.tmdDailyMission;
  }

  resetAttachment();

  const loadingId = addLoadingMessage(
    attachedImage
      ? "جاري فحص الصورة الحالية والتركيز على التفاصيل…"
      : attachedDoc
        ? "جاري قراءة المستند وترتيب أهم النقاط…"
        : "جاري تجهيز إجابة واضحة…"
  );

  try {
    // 1. SMART IDENTITY CHECK: If user asks about creator/developer/designer/formation
    if (!attachedImage && !attachedDoc && isCreatorOrIdentityQuestion(text)) {
      // Add slight natural delay for realistic high-end AI feel
      await new Promise(r => setTimeout(r, 450));
      removeLoadingMessage(loadingId);

      const dynamicReply = getDynamicCreatorResponse();
      state.messages.push({
        role: "assistant",
        content: dynamicReply
      });

      saveMessages();
      renderMessages();
      saveConversation();
      return;
    }

    // 2. Normal Request to Backend (or advanced mode routing)
    const hasImage = Boolean(attachedImage);
    const hasDocument = Boolean(attachedDoc);
    const runDualCompetition = activeAiMode === "competition" && !hasImage && !hasDocument;
    const apiMessages = buildApiMessages({
      applyModes: !runDualCompetition,
      ignoreAttachments: runDualCompetition,
      targetMessage: userMessage
    });

    if (runDualCompetition) {
      const competitionData = await runCompetitionMode(apiMessages, state.controller.signal);
      removeLoadingMessage(loadingId);

      state.messages.push({
        role: "assistant",
        content: competitionData.reply,
        mode: "competition",
        model: competitionData.model,
        provider: competitionData.provider
      });

      saveMessages();
      renderMessages();
      saveConversation();
      return;
    }

    const selectedModel = VALID_MODELS.has(state.model) ? state.model : MODELS.smart;
    let model = hasImage && selectedModel !== MODELS.minimax
      ? MODELS.vision
      : selectedModel;

    if (!hasImage && activeAiMode === "comparison") {
      model = hasTmdPro() ? MODELS.minimax : MODELS.smart;
    } else if (!hasImage && activeAiMode === "deep-search") {
      model = MODELS.smart;
    }

    const data = await requestChatCompletion(model, apiMessages, state.controller.signal, {
      web: state.webSearch === true
    });
    removeLoadingMessage(loadingId);

    let reply = typeof data.reply === "string" ? data.reply : "";
    reply = cleanAssistantReply(reply);

    if (!reply) {
      throw new Error("لم يرجع النموذج إجابة نصية.");
    }

    /*
     * The backend may report that MiniMax has no balance left and
     * that the request was served by Groq instead.
     */
    const notice = data?.notice && typeof data.notice.text === "string"
      ? { type: data.notice.type || "info", text: data.notice.text }
      : null;

    state.messages.push({
      role: "assistant",
      content: reply,
      mode: activeAiMode || undefined,
      model: typeof data.model === "string" ? data.model : model,
      provider: data.provider === "minimax" ? "minimax" : "groq",
      usage: data.usage && typeof data.usage === "object" ? data.usage : undefined,
      notice: notice || undefined,
      web: data.web && typeof data.web === "object"
        ? { ok: data.web.ok === true, count: Number(data.web.count) || 0 }
        : undefined
    });

    if (notice) {
      showToast(notice.text);
    }

    // Remember whether MiniMax has run out of balance.
    if (data.provider === "minimax") {
      setMiniMaxBillingBlocked(false);
    } else if (notice?.type === "billing") {
      setMiniMaxBillingBlocked(true);
    }

    // لا توجد مكافأة رصيد هنا: نعلّم المهمة مكتملة فقط بعد رد ناجح من Pro.
    if (isDailyMissionRequest && hasTmdPro()) {
      completeTmdDailyMission();
      showToast("أُنجزت مهمة Aso Pro اليومية. يعود تحدٍّ جديد غدًا.");
    }

    saveMessages();
    renderMessages();
    saveConversation();
  } catch (error) {
    removeLoadingMessage(loadingId);

    if (error?.name === "AbortError") {
      if (state.abortReason === "timeout") {
        const message = "استغرق الطلب وقتًا أطول من المتوقع، حاول مرة أخرى.";
        showToast(message);
        addErrorMessage(message);
      } else {
        showToast("تم إيقاف المعالجة.");
      }
    } else {
      console.warn("ASO (آسو الأذرع الأخطبوطية) Message Error:", error?.message || error);
      const message = error?.message || "تعذر الاتصال بالذكاء الاصطناعي، حاول مرة أخرى.";
      showToast(message);
      addErrorMessage(
        message,
        error?.notice
      );
    }
  } finally {
    window.clearTimeout(timeoutId);
    state.busy = false;
    state.controller = null;
    state.abortReason = "";
    setSendingState(false);
  }
}

function buildImageScanPrompt(content) {
  const requested = typeof content === "string" ? content.trim() : "";
  return requested
    ? `${IMAGE_SCAN_PROMPT}\n\nطلب المستخدم الإضافي:\n${requested}`
    : IMAGE_SCAN_PROMPT;
}

function buildApiMessages(options = {}) {
  const applyModes = options.applyModes !== false;
  const ignoreAttachments = options.ignoreAttachments === true;
  const targetMessage = options.targetMessage && typeof options.targetMessage === "object"
    ? options.targetMessage
    : null;
  const historyMessages = Array.isArray(state.messages) ? state.messages.slice(-16) : [];

  // Attachment routing is deliberately request-scoped. Looking for the last
  // image anywhere in history caused a stale first image to win after a second
  // image was selected. Only the message being sent may contribute an image or
  // file to this request.
  if (!ignoreAttachments && targetMessage?.image) {
    const prompt = buildImageScanPrompt(targetMessage.content);
    return [
      {
        role: "user",
        skill: normalizeSkillId(targetMessage.skill) || undefined,
        content: [
          {
            type: "text",
            text: applyModes
              ? withModeInstruction(prompt, targetMessage.mode)
              : prompt
          },
          {
            type: "image_url",
            image_url: { url: targetMessage.image }
          }
        ]
      }
    ];
  }

  if (!ignoreAttachments && targetMessage?.fileText) {
    const targetIndex = historyMessages.indexOf(targetMessage);
    const context = [];
    const contextStart = targetIndex === -1 ? Math.max(0, historyMessages.length - 3) : Math.max(0, targetIndex - 2);
    const contextEnd = targetIndex === -1 ? historyMessages.length - 1 : targetIndex;
    for (let i = contextStart; i < contextEnd; i += 1) {
      const msg = historyMessages[i];
      if (msg && (msg.role === "user" || msg.role === "assistant") && typeof msg.content === "string" && !msg.image && !msg.fileText) {
        context.push({ role: msg.role, content: msg.content.slice(-1200) });
      }
    }

    const filePrompt = applyModes
      ? withModeInstruction(targetMessage.content || "حلل الملف المرفق.", targetMessage.mode)
      : (targetMessage.content || "حلل الملف المرفق.");
    context.push({
      role: "user",
      skill: normalizeSkillId(targetMessage.skill) || undefined,
      content:
        `${filePrompt}\n\n` +
        `اسم الملف: ${targetMessage.fileName || "file"}\n\n` +
        `محتوى الملف:\n--- BEGIN FILE ---\n` +
        `${truncateText(targetMessage.fileText || "", 12000)}\n` +
        `--- END FILE ---`
    });
    return context;
  }

  return historyMessages
    .filter(msg => msg && (msg.role === "user" || msg.role === "assistant") && typeof msg.content === "string" && msg.content.trim() && !msg.image && !msg.fileText)
    .map(msg => {
      const content = msg.content.slice(-2500);
      const out = {
        role: msg.role,
        content: applyModes && msg.role === "user"
          ? withModeInstruction(content, msg.mode)
          : content
      };
      if (msg.role === "user" && normalizeSkillId(msg.skill)) out.skill = normalizeSkillId(msg.skill);
      return out;
    });
}

function cleanAssistantReply(text) {
  if (typeof text !== "string") return "";
  let res = text;
  res = res.replace(/<think>[\s\S]*?<\/think>/gi, "");
  res = res.replace(/<analysis>[\s\S]*?<\/analysis>/gi, "");
  res = res.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "");
  res = res.replace(/<think>[\s\S]*$/gi, "");
  res = res.replace(/<\/?(?:think|analysis|thinking)>/gi, "");
  res = res.replace(/^\s*(reasoning|analysis|thoughts?)\s*:\s*/i, "");
  res = res.replace(/\n{3,}/g, "\n\n");
  return res.trim();
}


/* =========================================================
   14. MESSAGE RENDERING & MARKDOWN
   ========================================================= */
function renderMessages() {
  if (!chat) return;
  chat.innerHTML = "";

  if (!state.messages.length) {
    if (welcome) {
      welcome.style.display = "";
      chat.appendChild(welcome);
    }
    return;
  }

  if (welcome) welcome.style.display = "none";
  state.messages.forEach(renderMessage);
  scrollToBottom();

  // رسائل بشارات مهارات والكتالوج لم يُحمَّل بعد؟ حمّله لإظهار الشارات.
  if (!getSkillsCatalog() && state.messages.some((m) => m && m.skill)) {
    warmSkillsOnce();
  }
}

function renderMessage(message, index) {
  const wrapper = document.createElement("div");
  wrapper.className = `message ${message.role}`;

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  if (message.role === "user") {
    avatar.textContent = "أنت";
  } else {
    avatar.classList.add("is-bot");
    avatar.innerHTML = botSparkHTML();
  }

  const content = document.createElement("div");
  content.className = "message-content";

  // Provider notice (billing / fallback)
  if (message.notice && typeof message.notice.text === "string") {
    const notice = document.createElement("div");
    notice.className = "message-notice";
    notice.innerHTML = UI_ICONS.info + `<span>${escapeHTML(message.notice.text)}</span>`;
    content.appendChild(notice);
  }

  // Attached Image
  if (message.image) {
    const img = document.createElement("img");
    img.src = message.image;
    img.alt = message.imageName || "صورة";
    img.className = "message-image";
    content.appendChild(img);
  }

  // Attached File
  if (message.fileName) {
    const fileBox = document.createElement("div");
    fileBox.className = "message-file";
    fileBox.innerHTML = UI_ICONS.paperclip + `<span>${escapeHTML(message.fileName)}</span>`;
    content.appendChild(fileBox);
  }

  // Active skill badge (مهارة ASO المستخدمة في الرسالة)
  if (message.skill) {
    const skillCatalog = getSkillsCatalog();
    const skill = skillCatalog ? skillCatalog.getSkill(message.skill) : null;
    if (skill) {
      const skillBadge = document.createElement("div");
      skillBadge.className = "message-skill-badge";
      skillBadge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${skill.icon}"/></svg><span>${escapeHTML(skill.title)}</span>`;
      content.appendChild(skillBadge);
    }
  }

  // Active AI mode badge
  if (message.mode && AI_MODES[message.mode]) {
    const modeBadge = document.createElement("div");
    modeBadge.className = "message-mode-badge";
    modeBadge.appendChild(cloneAiModeIcon(message.mode));
    const modeLabel = document.createElement("span");
    modeLabel.className = "message-mode-badge__label";
    modeLabel.textContent = AI_MODES[message.mode].title;
    modeBadge.appendChild(modeLabel);
    content.appendChild(modeBadge);
  }

  // Text Content
  if (message.content) {
    const text = document.createElement("div");
    text.className = "message-text";
    text.innerHTML = renderMarkdown(message.content);
    content.appendChild(text);

    // Show the actual provider/model and token usage returned by the API.
    if (message.role === "assistant" && message.model) {
      const meta = document.createElement("div");
      meta.className = "message-meta";

      const modelLabels = {
        [MODELS.smart]: "GPT OSS 120B",
        [MODELS.fast]: "GPT OSS 20B",
        [MODELS.vision]: "Qwen Vision 27B",
        [MODELS.minimax]: "MiniMax M3"
      };

      const parts = [modelLabels[message.model] || message.model];
      const totalTokens = Number(message.usage?.total_tokens);
      if (Number.isFinite(totalTokens) && totalTokens >= 0) {
        parts.push(`الاستخدام: ${totalTokens.toLocaleString("ar-EG")} توكن`);
      }
      if (message.web && message.web.count > 0) {
        parts.push(`بحث الإنترنت: ${message.web.count.toLocaleString("ar-EG")} مصادر`);
      }

      meta.textContent = parts.join(" • ");
      content.appendChild(meta);
    }

    if (message.role === "assistant" && message.mode === "competition") {
      content.appendChild(createCompetitionChoiceActions());
    }

    // Message Actions Toolbar (Copy & TTS)
    const actions = document.createElement("div");
    actions.className = "message-actions";

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.innerHTML = UI_ICONS.copy + `<span>نسخ</span>`;
    copyBtn.setAttribute("aria-label", "نسخ نص الرسالة");
    copyBtn.addEventListener("click", async () => {
      try {
        await copyTextToClipboard(message.content);
        showToast("تم نسخ النص", "success");
      } catch (err) {
        showToast("تعذر النسخ من هذا المتصفح.", "error");
      }
    });
    actions.appendChild(copyBtn);

    if ("speechSynthesis" in window) {
      const speakBtn = document.createElement("button");
      speakBtn.className = "msg-action-btn";
      speakBtn.innerHTML = UI_ICONS.volume + `<span>استماع</span>`;
      speakBtn.setAttribute("aria-label", "الاستماع إلى الرسالة");
      speakBtn.addEventListener("click", () => speakText(message.content));
      actions.appendChild(speakBtn);
    }

    content.appendChild(actions);
  }

  wrapper.appendChild(avatar);
  wrapper.appendChild(content);
  chat.appendChild(wrapper);

  // فحص حيّ للروابط الظاهرة في الرسالة (بطاقات الروابط)
  if (typeof window !== "undefined" && window.AsoLinkCards && typeof window.AsoLinkCards.scheduleLinkChecks === "function") {
    window.AsoLinkCards.scheduleLinkChecks(content);
  }
}

function speakText(text) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();

  const clean = text.replace(/```[\s\S]*?```/g, "").replace(/[*#_~`]/g, "").slice(0, 500);
  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.lang = "ar-SA";
  utterance.rate = 1.0;
  window.speechSynthesis.speak(utterance);
  showToast("جاري القراءة الصوتية...");
}


function createCompetitionChoiceActions() {
  const wrap = document.createElement("div");
  wrap.className = "mode-choice-actions";

  const choices = [
    {
      label: "اعتماد النتيجة الأولى",
      prompt: "اعتمد النتيجة الأولى من وضع المنافسة وحوّلها إلى خطة نهائية مختصرة ومنظمة."
    },
    {
      label: "اعتماد النتيجة الثانية",
      prompt: "اعتمد النتيجة الثانية من وضع المنافسة وحوّلها إلى خطة نهائية مختصرة ومنظمة."
    },
    {
      label: "ادمج الأفضل",
      prompt: "ادمج أفضل ما في النتيجتين من وضع المنافسة وقدّم نسخة نهائية واحدة أقوى وأكثر دقة."
    }
  ];

  for (const choice of choices) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mode-choice-btn";
    btn.textContent = choice.label;
    btn.addEventListener("click", () => {
      if (!input) return;
      input.value = choice.prompt;
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 180) + "px";
      input.focus();
      updateComposerState();
      showToast("تم تجهيز اختيارك في صندوق الكتابة.", "success");
    });
    wrap.appendChild(btn);
  }

  return wrap;
}

function renderMarkdown(text) {
  let html = escapeHTML(text);

  // Preserve code verbatim while formatting prose.
  const codeBlocks = [];
  html = html.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
    const displayLang = lang || "code";
    const block = `
      <div class="code-block-wrapper">
        <div class="code-header">
          <span>${displayLang}</span>
          <button class="copy-code-btn" type="button" aria-label="نسخ الكود">${UI_ICONS.copy}<span>نسخ الكود</span></button>
        </div>
        <pre><code class="language-${displayLang}">${code.trim()}</code></pre>
      </div>
    `;
    const token = "\u0000BLOCK" + codeBlocks.length + "\u0000";
    codeBlocks.push(block);
    return token;
  });

  // Inline code
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");

  // Bold & Italic
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  // Headings
  html = html.replace(/^### (.*$)/gim, "<h3>$1</h3>");
  html = html.replace(/^## (.*$)/gim, "<h2>$1</h2>");
  html = html.replace(/^# (.*$)/gim, "<h1>$1</h1>");

  // Ordered and unordered lists
  html = html.replace(/^\s*\d+[.)]\s+(.*$)/gim, "<oli>$1</oli>");
  html = html.replace(/(<oli>.*<\/oli>)/gim, "<ol>$1</ol>");
  html = html.replace(/<\/ol>\s*<ol>/gim, "").replace(/<\/?oli>/g, tag => tag.replace("oli", "li"));
  html = html.replace(/^\s*[-*]\s+(.*$)/gim, "<li>$1</li>");
  html = html.replace(/(<li>.*<\/li>)/gim, "<ul>$1</ul>");
  html = html.replace(/<\/ul>\s*<ul>/gim, "");

  // Line breaks to paragraphs
  const paragraphs = html.split(/\n\n+/);
  html = paragraphs.map(p => {
    const trimmed = p.trim();
    if (trimmed.startsWith("\u0000BLOCK") || trimmed.startsWith("<h") || trimmed.startsWith("<ul") || trimmed.startsWith("<ol") || trimmed.startsWith("<div")) {
      return trimmed;
    }
    return `<p>${trimmed.replace(/\n/g, "<br>")}</p>`;
  }).join("");

  html = html.replace(/\u0000BLOCK(\d+)\u0000/g, (_, index) => codeBlocks[Number(index)] || "");

  // بطاقات الروابط: كل رابط يتحول إلى بطاقة بفحص أمان للرابط
  if (typeof window !== "undefined" && window.AsoLinkCards && typeof window.AsoLinkCards.replaceLinksWithCards === "function") {
    html = window.AsoLinkCards.replaceLinksWithCards(html);
  }

  return html;
}

window.copyCodeFromBlock = function(btn) {
  const pre = btn.closest(".code-block-wrapper")?.querySelector("pre code");
  if (pre) {
    copyTextToClipboard(pre.innerText || pre.textContent)
      .then(() => {
        btn.innerHTML = UI_ICONS.check + "<span>تم النسخ</span>";
        setTimeout(() => { btn.innerHTML = UI_ICONS.copy + "<span>نسخ الكود</span>"; }, 1800);
        showToast("تم نسخ الكود", "success");
      })
      .catch(() => showToast("تعذر النسخ من هذا المتصفح.", "error"));
  }
};

/*
 * استبدال onclick المضمّن: تفويض نقرات موحّد لأزرار نسخ الكود
 * (يسمح لاحقًا بسياسة CSP أكثر صرامة).
 */
document.addEventListener("click", (event) => {
  const target = event.target;
  const btn = target && typeof target.closest === "function"
    ? target.closest(".copy-code-btn")
    : null;
  if (btn) window.copyCodeFromBlock(btn);
});

/* نافذة تفعيل كود اشتراك Aso Pro */
document.getElementById("proCodeModalClose")?.addEventListener("click", closeProCodeModal);
document.getElementById("proCodeModalBackdrop")?.addEventListener("click", (event) => {
  if (event.target?.id === "proCodeModalBackdrop") closeProCodeModal();
});
document.getElementById("proCodeForm")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = document.getElementById("proCodeInput");
  const errorEl = document.getElementById("proCodeError");
  const code = (input?.value || "").trim();
  if (!code) {
    if (errorEl) errorEl.textContent = "أدخل كود الاشتراك أولًا.";
    return;
  }
  setProCode(code);
  closeProCodeModal();
  if (state && VALID_MODELS && VALID_MODELS.has(MODELS.minimax)) {
    state.model = MODELS.minimax;
    safeSetItem(STORAGE_KEYS.model, state.model);
  }
  if (typeof updateModelUI === "function") updateModelUI();
  showToast("تم حفظ كود الاشتراك — سيتم التحقق منه على الخادم مع أول طلب.", "success");
});

/*
 * Robust clipboard copy: navigator.clipboard is missing or blocked in many
 * mobile browsers and in-app webviews (and anything not on HTTPS), which made
 * the copy buttons silently dead. Fall back to the legacy execCommand path.
 */
async function copyTextToClipboard(text) {
  const value = String(text ?? "");
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch (err) {
      // fall through to the legacy path below
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-1000px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  const selection = document.getSelection();
  const previousRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch (err) {
    copied = false;
  }
  textarea.remove();
  if (previousRange && selection) {
    selection.removeAllRanges();
    selection.addRange(previousRange);
  }
  if (!copied) throw new Error("copy failed");
}

function escapeHTML(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


/* =========================================================
   15. LOADING & ERROR STATES
   ========================================================= */
let loadingCounter = 0;

function addLoadingMessage(label = "جاري تجهيز إجابة واضحة…") {
  const id = ++loadingCounter;
  const wrapper = document.createElement("div");
  wrapper.className = "message assistant loading-message";
  wrapper.dataset.loadingId = String(id);
  wrapper.innerHTML = `
    <div class="message-avatar is-bot">${botSparkHTML()}</div>
    <div class="message-content">
      <div class="message-text">
        <span>${escapeHTML(label)}</span>
        <div class="typing-dots">
          <span></span><span></span><span></span>
        </div>
      </div>
    </div>
  `;
  chat?.appendChild(wrapper);
  scrollToBottom();
  return id;
}

function removeLoadingMessage(id) {
  chat?.querySelector(`[data-loading-id="${id}"]`)?.remove();
}

function addErrorMessage(message, notice) {
  if (!chat) return;
  const wrapper = document.createElement("div");
  wrapper.className = "message assistant";
  wrapper.innerHTML = `
    <div class="message-avatar is-bot">${botSparkHTML()}</div>
    <div class="message-content">
      ${notice ? `<div class="message-notice">${UI_ICONS.info}<span>${escapeHTML(notice)}</span></div>` : ""}
      <div class="message-text error-text">
        ${UI_ICONS.alert}<span>${escapeHTML(message)}</span>
      </div>
    </div>
  `;
  chat.appendChild(wrapper);
  scrollToBottom();
}

function setSendingState(sending) {
  if (!sendButton) return;
  if (sending) {
    updateComposerState();
    sendButton.classList.add("stop");
    sendButton.innerHTML = UI_ICONS.square;
    sendButton.setAttribute("aria-label", "إيقاف");
    sendButton.setAttribute("title", "إيقاف الطلب الحالي");
  } else {
    sendButton.classList.remove("stop");
    sendButton.innerHTML = UI_ICONS.send;
    sendButton.setAttribute("aria-label", "إرسال");
    sendButton.setAttribute("title", "إرسال (Enter)");
    updateComposerState();
  }
}

function stopRequest() {
  state.abortReason = "manual";
  if (state.controller) state.controller.abort();
}


function scrollToBottom() {
  requestAnimationFrame(() => {
    if (chat) chat.scrollTop = chat.scrollHeight;
  });
}


/* =========================================================
   16. LOCAL STORAGE & HISTORY MANAGEMENT
   ========================================================= */
function saveMessages() {
  try {
    state.messages = state.messages.slice(-50);
    safeSetItem(STORAGE_KEYS.messages, JSON.stringify(sanitizeMessagesForStorage(state.messages, 50)));
  } catch (error) {
    console.warn("Storage quota fallback:", error);
    const lightweight = state.messages.map(m => ({
      role: m.role,
      content: m.content,
      fileName: m.fileName
    }));
    try {
      safeSetItem(STORAGE_KEYS.messages, JSON.stringify(lightweight.slice(-25)));
    } catch {}
  }
}

function saveConversation() {
  try {
    const firstUser = state.messages.find(m => m.role === "user");
    if (!firstUser) return;
    const title = String(firstUser.content || "محادثة جديدة").slice(0, 50);

    const existing = state.conversations[state.conversations.length - 1];
    if (existing && existing.active) {
      existing.messages = state.messages.slice(-50);
      existing.title = title;
    } else {
      state.conversations.push({
        id: Date.now(),
        title,
        messages: state.messages.slice(-50),
        active: true
      });
    }

    state.conversations = state.conversations.slice(-30);
    state.conversations.forEach((c, idx) => {
      c.active = (idx === state.conversations.length - 1);
    });

    safeSetItem(STORAGE_KEYS.conversations, JSON.stringify(sanitizeConversationsForStorage(state.conversations)));
    renderHistory();
  } catch (e) {
    console.warn("Could not save conversation:", e);
  }
}

function renderHistory() {
  if (!historyList) return;
  historyList.innerHTML = "";

  if (!state.conversations.length) {
    historyList.innerHTML = `<div class="empty-history">${UI_ICONS.message}<span>لا توجد محادثات بعد</span><button class="empty-history-action" type="button">ابدأ محادثة جديدة</button></div>`;
    historyList.querySelector(".empty-history-action")?.addEventListener("click", createNewChat);
    return;
  }

  const list = [...state.conversations].reverse();
  list.forEach(conv => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `history-item ${conv.active ? "active" : ""}`;
    item.innerHTML = UI_ICONS.message + `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(conv.title || "محادثة جديدة")}</span>`;
    item.addEventListener("click", () => loadConversation(conv));
    historyList.appendChild(item);
  });
}

function loadConversation(conv) {
  if (!conv) return;
  state.messages = Array.isArray(conv.messages) ? [...conv.messages] : [];
  resetAttachment();
  renderMessages();
  closeSidebar?.click();
  saveMessages();
}

function createNewChat() {
  if (state.messages.length) {
    const firstUser = state.messages.find(m => m.role === "user");
    if (firstUser) {
      state.conversations.forEach(c => { c.active = false; });
      state.conversations.push({
        id: Date.now(),
        title: String(firstUser.content || "محادثة جديدة").slice(0, 50),
        messages: state.messages.slice(-50),
        active: false
      });
      state.conversations = state.conversations.slice(-30);
    }
  }

  state.messages = [];
  resetAttachment();
  renderMessages();
  saveMessages();
  safeSetItem(STORAGE_KEYS.conversations, JSON.stringify(sanitizeConversationsForStorage(state.conversations)));
  renderHistory();
  closeSidebar?.click();
  input?.focus();
  showToast("تم بدء محادثة جديدة");
}

function clearCurrentChat() {
  if (!state.messages.length) {
    showToast("المحادثة فارغة بالفعل.");
    return;
  }
  state.messages = [];
  resetAttachment();
  renderMessages();
  saveMessages();
  showToast("تم مسح المحادثة الحالية.");
}

function clearAllConversations() {
  if (!state.conversations.length && !state.messages.length) {
    showToast("لا يوجد سجل للمسح.");
    return;
  }
  state.messages = [];
  state.conversations = [];
  safeRemoveItem(STORAGE_KEYS.messages);
  safeRemoveItem(STORAGE_KEYS.conversations);
  resetAttachment();
  renderMessages();
  renderHistory();
  showToast("تم مسح كافة المحادثات والسجل بالكامل.");
}

function exportCurrentChat() {
  if (!state.messages.length) {
    showToast("لا توجد رسائل لتصديرها.");
    return;
  }

  let text = `# سجل محادثة ASO (آسو الأذرع الأخطبوطية)\n`;
  text += `تاريخ التصدير: ${new Date().toLocaleString("ar-EG")}\n`;
  text += `تصميم الأداة: ياسين عمرو\n`;
  text += `---------------------------------------------------\n\n`;

  state.messages.forEach(m => {
    const role = m.role === "user" ? "المستخدم" : "ASO (آسو الأذرع الأخطبوطية)";
    text += `${role}:\n${m.content || ""}\n\n`;
  });

  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `tmd-ai-chat-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("تم تصدير المحادثة كملف نصي بنجاح!");
}


/* =========================================================
   17. MODALS & UTILITIES
   ========================================================= */

function setupLampEntrance() {
  // فتح الموقع فورًا بلا مقدمة إجبارية تمنع التصفح 14 ثانية: تُفتح صفحة الهبوط
  // والتطبيق مباشرةً، ويبقى عرض 2009–2027 متاحًا بضغطة من زر الإعادة فقط.
  try { sessionStorage.setItem("aso_2027_intro_seen", "1"); } catch (_) { /* Optional storage. */ }
  releaseWelcomeOverlay();
}

function setupCountdownReplay() {
  const replay = document.getElementById("replayCountdownBtn");
  if (!replay) return;
  replay.addEventListener("click", () => {
    if (window.AsoCountdown2027 && typeof window.AsoCountdown2027.start === "function") {
      beginCountdownPrologue();
    } else if (typeof showToast === "function") {
      showToast("عرض 2027 غير متاح حاليًا.");
    }
  });
}

/*
 * The dedication is intentionally not available through a normal click.
 * A continuous 900 ms press is required on the designer card inside Settings.
 * Pointer Events make the same gesture work with touch, pen, and mouse.
 */
function setupDedicationLetter() {
  if (!dedicationTrigger || !dedicationModalBackdrop) return;

  let holdTimer = null;
  let activePointerId = null;
  let startPoint = null;
  let keyboardHolding = false;

  const settingsAreOpen = () => Boolean(
    modalBackdrop && !modalBackdrop.classList.contains("hidden")
  );

  const cancelHold = () => {
    if (holdTimer !== null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
    activePointerId = null;
    startPoint = null;
    keyboardHolding = false;
    dedicationTrigger.classList.remove("is-holding");
  };

  cancelDedicationHold = cancelHold;

  const beginHold = () => {
    if (holdTimer !== null || !settingsAreOpen() || !dedicationModalBackdrop.classList.contains("hidden")) {
      return false;
    }

    // Restart the progress line reliably for consecutive gestures.
    dedicationTrigger.classList.remove("is-holding");
    void dedicationTrigger.offsetWidth;
    dedicationTrigger.classList.add("is-holding");

    holdTimer = window.setTimeout(() => {
      holdTimer = null;
      cancelHold();
      openDedicationLetter();
    }, DEDICATION_HOLD_DURATION_MS);
    return true;
  };

  dedicationTrigger.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;

    activePointerId = event.pointerId;
    startPoint = { x: event.clientX, y: event.clientY };
    if (!beginHold()) {
      activePointerId = null;
      startPoint = null;
      return;
    }

    try {
      dedicationTrigger.setPointerCapture(event.pointerId);
    } catch (_) {
      // Pointer capture is an enhancement; the timer still works without it.
    }
  });

  dedicationTrigger.addEventListener("pointermove", (event) => {
    if (event.pointerId !== activePointerId || !startPoint) return;
    const distance = Math.hypot(event.clientX - startPoint.x, event.clientY - startPoint.y);
    if (distance > 14) cancelHold();
  });

  ["pointerup", "pointercancel", "lostpointercapture"].forEach((eventName) => {
    dedicationTrigger.addEventListener(eventName, (event) => {
      if (event.pointerId === activePointerId) cancelHold();
    });
  });

  // A keyboard user can perform the same deliberate hold with Enter or Space.
  dedicationTrigger.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (event.repeat || keyboardHolding) return;
    keyboardHolding = beginHold();
  });

  dedicationTrigger.addEventListener("keyup", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (keyboardHolding) cancelHold();
  });

  dedicationTrigger.addEventListener("blur", () => {
    if (keyboardHolding) cancelHold();
  });

  // Prevent the browser's own long-press menu from interrupting the gesture.
  dedicationTrigger.addEventListener("contextmenu", (event) => event.preventDefault());
  dedicationTrigger.addEventListener("dragstart", (event) => event.preventDefault());
  dedicationTrigger.addEventListener("click", (event) => event.preventDefault());

  window.addEventListener("blur", cancelHold);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelHold();
  });

  dedicationModalClose?.addEventListener("click", () => closeDedicationLetter());
  dedicationGateClose?.addEventListener("click", () => closeDedicationLetter());
  dedicationModalBackdrop.addEventListener("click", (event) => {
    if (event.target === dedicationModalBackdrop) closeDedicationLetter();
  });

  dedicationPasswordToggle?.addEventListener("click", () => {
    const reveal = dedicationPassword.type === "password";
    dedicationPassword.type = reveal ? "text" : "password";
    dedicationPasswordToggle.textContent = reveal ? "إخفاء" : "إظهار";
    dedicationPasswordToggle.setAttribute("aria-label", reveal ? "إخفاء كلمة السر" : "إظهار كلمة السر");
    dedicationPasswordToggle.setAttribute("aria-pressed", String(reveal));
    dedicationPassword.focus();
  });

  dedicationPasswordForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!dedicationPassword || !dedicationPasswordError) return;
    const suppliedPassword = dedicationPassword.value.trim();
    dedicationPasswordError.textContent = "";

    // Empty submits never burn an attempt: only real guesses count.
    if (!suppliedPassword) {
      dedicationPasswordError.textContent = "اكتب كلمة السر الأول عشان نفتح الرسالة.";
      dedicationPassword.focus();
      return;
    }

    const lock = window.TMDDedicationLock;
    if (!lock) {
      dedicationPasswordError.textContent = "أداة فك التشفير مش محمّلة. حدّث الصفحة وجرّب تاني.";
      return;
    }

    const lockedForSeconds = dedicationLockRemainingSeconds();
    if (lockedForSeconds > 0) {
      dedicationPasswordError.textContent = `محاولات كتير في وقت قصير. استنى ${lockedForSeconds} ثانية وجرّب تاني.`;
      return;
    }

    const submit = dedicationPasswordForm.querySelector('button[type="submit"]');
    const submitLabel = submit?.textContent || "";
    if (submit) {
      submit.disabled = true;
      submit.textContent = "بنجهّز الرسالة…";
    }
    dedicationPasswordForm.setAttribute("aria-busy", "true");

    try {
      // Everything happens on this device: fetch the encrypted file, derive
      // the key from the code and decrypt. No request carries the code.
      const payloadUrl = activeDedicationVault === "soul" ? SOUL_DEDICATION_PAYLOAD_URL : DEDICATION_PAYLOAD_URL;
      const letter = await lock.fetchAndDecrypt(payloadUrl, suppliedPassword, {
        fetch: window.fetch.bind(window)
      });

      if (!lock.isValidLetter(letter)) {
        clearFamilyLetter();
        dedicationPasswordError.textContent = "الرسالة وصلت لكن محتواها مش مكتمل. كلم صاحب الموقع.";
        return;
      }

      const renderedSections = renderFamilyLetter(letter);
      if (renderedSections === 0) {
        // A successful decrypt with nothing renderable must never leave the
        // gate closed on a blank page.
        clearFamilyLetter();
        dedicationPasswordError.textContent = "الرسالة وصلت لكن محتواها مش مكتمل. كلم صاحب الموقع.";
        return;
      }

      resetDedicationAttempts();
      showDedicationLetter();
      dedicationPassword.value = "";
    } catch (error) {
      const code = error?.code || "";
      if (code === "WRONG_CODE") {
        const { remaining, lockedFor } = registerDedicationFailure();
        dedicationPassword.value = "";
        dedicationPassword.select();
        dedicationPasswordError.textContent = lockedFor > 0
          ? `الكود مش مظبوط. محاولات كتير، استنى ${lockedFor} ثانية وجرّب تاني.`
          : `الكود مش مظبوط، جرّب تاني. ${dedicationAttemptsHint(remaining)}`;
      } else if (code === "EMPTY_CODE") {
        dedicationPasswordError.textContent = "اكتب كلمة السر الأول عشان نفتح الرسالة.";
      } else if (code === "UNSUPPORTED" || code === "INVALID_PAYLOAD") {
        dedicationPasswordError.textContent = error.message || "مش قادرين نفتح الرسالة على الجهاز ده.";
      } else if (code === "NETWORK") {
        dedicationPasswordError.textContent = "في مشكلة اتصال. اتأكد من الإنترنت وجرّب تاني.";
      } else {
        dedicationPasswordError.textContent = "مش قادرين نفتح الرسالة دلوقتي. حدّث الصفحة وجرّب تاني.";
      }
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = submitLabel;
      }
      dedicationPasswordForm.removeAttribute("aria-busy");
    }
  });

  dedicationModalBackdrop.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDedicationLetter();
      return;
    }
    if (event.key !== "Tab") return;
    const activeDialog = dedicationLetter?.hidden ? dedicationGate : dedicationLetter;
    const focusable = activeDialog?.querySelectorAll('button:not([disabled]), input:not([disabled])') || [];
    const stops = Array.from(focusable).filter((element) => !element.hidden);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  setupSoulVaultTrigger();
}

function setupSoulVaultTrigger() {
  if (!soulVaultTrigger) return;
  let timer = null;
  let pointerId = null;
  let startPoint = null;
  let keyboardHolding = false;

  const cancel = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    pointerId = null;
    startPoint = null;
    keyboardHolding = false;
    soulVaultTrigger.classList.remove("is-holding");
  };
  const begin = () => {
    if (timer !== null || dedicationLetter?.hidden || dedicationModalBackdrop?.classList.contains("hidden")) return false;
    soulVaultTrigger.classList.remove("is-holding");
    void soulVaultTrigger.offsetWidth;
    soulVaultTrigger.classList.add("is-holding");
    timer = window.setTimeout(() => {
      timer = null;
      cancel();
      openDedicationLetter("soul");
    }, DEDICATION_HOLD_DURATION_MS);
    return true;
  };

  soulVaultTrigger.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
    pointerId = event.pointerId;
    startPoint = { x: event.clientX, y: event.clientY };
    if (!begin()) { pointerId = null; startPoint = null; return; }
    try { soulVaultTrigger.setPointerCapture(event.pointerId); } catch (_) { /* Optional enhancement. */ }
  });
  soulVaultTrigger.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointerId || !startPoint) return;
    if (Math.hypot(event.clientX - startPoint.x, event.clientY - startPoint.y) > 14) cancel();
  });
  ["pointerup", "pointercancel", "lostpointercapture"].forEach((eventName) => {
    soulVaultTrigger.addEventListener(eventName, (event) => { if (event.pointerId === pointerId) cancel(); });
  });
  soulVaultTrigger.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (event.repeat || keyboardHolding) return;
    keyboardHolding = begin();
  });
  soulVaultTrigger.addEventListener("keyup", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (keyboardHolding) cancel(); }
  });
  soulVaultTrigger.addEventListener("blur", () => { if (keyboardHolding) cancel(); });
  soulVaultTrigger.addEventListener("contextmenu", (event) => event.preventDefault());
  soulVaultTrigger.addEventListener("click", (event) => event.preventDefault());
  window.addEventListener("blur", cancel);
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); });
}

function renderFamilyLetter(letter) {
  if (!dedicationTitle || !dedicationMessageContent) return 0;
  dedicationTitle.textContent = String(letter.title || "إلى عيلتي").slice(0, 120);
  dedicationMessageContent.replaceChildren();

  let renderedSections = 0;
  for (const member of letter.members.slice(0, 8)) {
    if (!member || typeof member.name !== "string" || !Array.isArray(member.paragraphs)) continue;
    const section = document.createElement("section");
    section.className = "family-letter-section";
    const heading = document.createElement("h3");
    heading.className = "family-letter-section__name";
    heading.textContent = member.name.slice(0, 80);
    section.appendChild(heading);

    for (const paragraph of member.paragraphs.slice(0, 6)) {
      if (typeof paragraph !== "string") continue;
      const node = document.createElement("p");
      node.textContent = paragraph.slice(0, 1800);
      section.appendChild(node);
    }
    // Only count sections that actually carry copy, so an empty payload can
    // never be presented as a successfully opened letter.
    if (section.querySelector("p")) {
      dedicationMessageContent.appendChild(section);
      renderedSections += 1;
    }
  }
  return renderedSections;
}

function clearFamilyLetter() {
  if (dedicationMessageContent) dedicationMessageContent.replaceChildren();
  if (dedicationTitle) dedicationTitle.textContent = "إلى عيلتي";
  if (dedicationLetterEyebrow?.childNodes[1]) dedicationLetterEyebrow.childNodes[1].nodeValue = " رسالة خاصة · لعيلتي الحبيبة ";
  if (dedicationGateTitle) dedicationGateTitle.textContent = "رسالة مقفولة";
  if (dedicationGateHint) dedicationGateHint.textContent = "اكتب كلمة السر عشان تفتح الرسالة.";
  if (dedicationGateEyebrow) dedicationGateEyebrow.textContent = "رسالة عائلية خاصة";
}

function setDedicationGateVisible(visible) {
  if (!dedicationGate) return;
  dedicationGate.hidden = !visible;
  dedicationGate.classList.toggle("hidden", !visible);
  if (visible) dedicationGate.removeAttribute("aria-hidden");
  else dedicationGate.setAttribute("aria-hidden", "true");
}

function hideDedicationLetter() {
  if (!dedicationLetter) return;
  dedicationLetter.hidden = true;
  dedicationLetter.classList.add("hidden");
  dedicationLetter.setAttribute("aria-hidden", "true");
}

function showDedicationLetter() {
  // The backdrop must be on screen before the letter is revealed, otherwise
  // a closed gate can swallow the unlocked letter.
  dedicationModalBackdrop?.classList.remove("hidden");
  setDedicationGateVisible(false);
  if (!dedicationLetter) return;
  dedicationLetter.hidden = false;
  dedicationLetter.classList.remove("hidden");
  dedicationLetter.removeAttribute("aria-hidden");
  dedicationLetter.scrollTop = 0;
  requestAnimationFrame(() => dedicationModalClose?.focus());
}

/*
 * A static encrypted file has no server to rate-limit guessing, so the page
 * keeps a small local cooldown: five wrong codes pause the gate for a minute.
 * It is a speed bump, not the security boundary — the AES-GCM payload and the
 * PBKDF2 work factor are. The real defence is a code nobody can guess.
 */
function readDedicationAttempts() {
  const stored = safeReadJSON(DEDICATION_ATTEMPTS_KEY, null);
  const failures = Math.max(0, Math.min(DEDICATION_MAX_FAILURES, Number(stored?.failures) || 0));
  const lockedUntil = Math.max(0, Number(stored?.lockedUntil) || 0);
  return { failures, lockedUntil };
}

function dedicationLockRemainingSeconds() {
  const { lockedUntil } = readDedicationAttempts();
  return Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
}

function registerDedicationFailure() {
  const now = Date.now();
  const { failures } = readDedicationAttempts();
  const nextFailures = failures + 1;
  if (nextFailures >= DEDICATION_MAX_FAILURES) {
    safeSetItem(DEDICATION_ATTEMPTS_KEY, JSON.stringify({
      failures: 0,
      lockedUntil: now + DEDICATION_LOCK_MS
    }));
    return { remaining: DEDICATION_MAX_FAILURES, lockedFor: Math.round(DEDICATION_LOCK_MS / 1000) };
  }
  safeSetItem(DEDICATION_ATTEMPTS_KEY, JSON.stringify({ failures: nextFailures, lockedUntil: 0 }));
  return { remaining: DEDICATION_MAX_FAILURES - nextFailures, lockedFor: 0 };
}

function resetDedicationAttempts() {
  safeRemoveItem(DEDICATION_ATTEMPTS_KEY);
}

function dedicationAttemptsHint(remaining) {
  if (remaining <= 1) return "دي آخر محاولة قبل القفل المؤقت.";
  if (remaining === 2) return "فاضلك محاولتين.";
  return `فاضلك ${remaining} محاولات.`;
}

function openDedicationLetter(vault = "family") {
  if (!dedicationModalBackdrop) return;
  cancelDedicationHold();
  activeDedicationVault = vault === "soul" ? "soul" : "family";
  modalBackdrop?.classList.add("hidden");
  developerModalBackdrop?.classList.add("hidden");
  setDedicationGateVisible(true);
  hideDedicationLetter();
  clearFamilyLetter();
  if (activeDedicationVault === "soul") {
    if (dedicationGateTitle) dedicationGateTitle.textContent = "خزنة سرية";
    if (dedicationGateHint) dedicationGateHint.textContent = "اكتب كلمة السر لفتح الرسالة الخاصة بروح الروح.";
    if (dedicationGateEyebrow) dedicationGateEyebrow.textContent = "مساحة خاصة جدًا";
    if (dedicationLetterEyebrow?.childNodes[1]) dedicationLetterEyebrow.childNodes[1].nodeValue = " رسالة خاصة · لروح الروح ";
  }
  if (dedicationPassword) dedicationPassword.value = "";
  if (dedicationPasswordError) dedicationPasswordError.textContent = "";
  if (dedicationPassword?.type === "text") dedicationPassword.type = "password";
  if (dedicationPasswordToggle) {
    dedicationPasswordToggle.textContent = "إظهار";
    dedicationPasswordToggle.setAttribute("aria-label", "إظهار كلمة السر");
    dedicationPasswordToggle.setAttribute("aria-pressed", "false");
  }
  dedicationModalBackdrop.classList.remove("hidden");
  requestAnimationFrame(() => dedicationPassword?.focus());
}

function closeDedicationLetter(returnToSettings) {
  if (!dedicationModalBackdrop) return;
  const shouldReturnToSettings = returnToSettings === undefined ? activeDedicationVault === "family" : returnToSettings;
  cancelDedicationHold();
  dedicationModalBackdrop.classList.add("hidden");
  setDedicationGateVisible(true);
  hideDedicationLetter();
  clearFamilyLetter();
  activeDedicationVault = "family";
  if (dedicationPassword) dedicationPassword.value = "";
  if (shouldReturnToSettings && modalBackdrop) {
    modalBackdrop.classList.remove("hidden");
    requestAnimationFrame(() => dedicationTrigger?.focus());
  }
}

function openSettings() {
  syncFloatingBubbleToggle();
  openSettings.previouslyFocused = document.activeElement;
  modalBackdrop?.classList.remove("hidden");
  requestAnimationFrame(() => modalClose?.focus());
}

function closeSettings() {
  cancelDedicationHold();
  modalBackdrop?.classList.add("hidden");
  if (openSettings.previouslyFocused instanceof HTMLElement) openSettings.previouslyFocused.focus();
}

function showToast(message, requestedType) {
  if (!toast) return;
  const text = String(message || "");
  const type = requestedType || (/خطأ|تعذر|فشل|غير صحيحة|مرفوض/i.test(text)
    ? "error"
    : (/جار|انتظر|تنبيه|رصيد/i.test(text) ? "info" : "success"));
  const icon = type === "error" ? UI_ICONS.alert : (type === "info" ? UI_ICONS.info : UI_ICONS.check);
  toast.classList.remove("is-error", "is-info", "is-warning");
  if (type !== "success") toast.classList.add(`is-${type}`);
  toast.innerHTML = icon + `<span>${escapeHTML(text)}</span>`;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3200);
}

function truncateText(text, limit) {
  if (typeof text !== "string") return "";
  if (text.length <= limit) return text;
  return text.slice(0, limit) + "\n\n[تم اختصار باقي المحتوى بسبب الحجم]";
}


/* =========================================================
   18. GLOBAL DEBUG OBJECT
   ========================================================= */
window.TMDAI = {
  state,
  sendMessage,
  resetAttachment,
  createNewChat,
  stopRequest,
  togglePlusMenu,
  closePlusMenu,
  setFloatingBubbleEnabled,
  showToast,
  activeSkill,
  applyWithSkill,
  updateSkillChip
};

console.log("ASO (آسو الأذرع الأخطبوطية) loaded — ياسين عمرو");

