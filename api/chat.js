"use strict";

/* =========================================================
   ASO (آسو الأذرع الأخطبوطية)
   Groq + MiniMax API Router
   Vercel Serverless Function
   /api/chat.js
   ========================================================= */

const { safeEqual } = require("./_auth");
const { applyCors } = require("./_cors");
const { enforceRateLimit, resetRateLimits } = require("./_ratelimit");
const {
  getRotatedGroqApiKeys,
  canRetryGroqWithAnotherKey
} = require("./_groq-keys");
const {
  getGroupBaseUrl,
  getGroupChatModel,
  getRotatedGroupApiKeys,
  isGroupChatConfigured
} = require("./_group");
const skillsCatalog = require("../skills-catalog.js");
const { searchWeb, buildSearchContext } = require("./_websearch");

const GROQ_URL =
  "https://api.groq.com/openai/v1/chat/completions";

/*
 * المفتاح الأساسي GROQ_API_KEY والمفتاح الإضافي GROQ_API_KEY2
 * يُداران في _groq-keys.js: تدوير لتوزيع الحصة، وانتقال تلقائي عند الفشل.
 */
function getGroqKeys() {
  return getRotatedGroqApiKeys(process.env.GROQ_API_KEY);
}

const MINIMAX_URL =
  "https://api.minimax.io/v1/chat/completions";


/* =========================================================
   MODELS
   ========================================================= */

const MINIMAX_MODEL =
  "MiniMax-M3";

const GROQ_MODELS =
  new Set(
    [
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
      "qwen/qwen3.8-27b"
    ]
  );

const ALLOWED_MODELS =
  new Set(
    [
      ...GROQ_MODELS,
      MINIMAX_MODEL
    ]
  );


const CONFIGURED_TEXT_MODEL =
  String(
    process.env.GROQ_MODEL ||
    "openai/gpt-oss-120b"
  ).trim();


const DEFAULT_TEXT_MODEL =
  GROQ_MODELS.has(CONFIGURED_TEXT_MODEL)
    ? CONFIGURED_TEXT_MODEL
    : "openai/gpt-oss-120b";


const FALLBACK_TEXT_MODEL =
  "openai/gpt-oss-20b";


/*
 * سلسلة النماذج البديلة للنصوص.
 * إذا أعاد Groq خطأ 403/404 لنموذج
 * (نموذج غير متاح أو غير مصرح لمفتاحك)
 * نجرّب النموذج التالي تلقائيًا.
 */

const TEXT_FALLBACK_CHAIN =
  [
    ...new Set(
      [
        DEFAULT_TEXT_MODEL,
        "openai/gpt-oss-120b",
        FALLBACK_TEXT_MODEL
      ]
    )
  ];


/*
 * نموذج الرؤية (الصور).
 * نموذج qwen/qwen3.6-27b تم إيقافه من Groq،
 * لذلك لا يُقبل إلا qwen3.8 حتى لو كان
 * GROQ_VISION_MODEL مضبوطًا على قيمة قديمة.
 */

const CONFIGURED_VISION_MODEL =
  String(
    process.env.GROQ_VISION_MODEL ||
    "qwen/qwen3.8-27b"
  ).trim();


const VISION_MODEL =
  "qwen/qwen3.8-27b";

/*
 * حد التوكنات المولَّدة في الرد (كان 1200 وكان يقطع الردود الطويلة).
 * يمكن تغييره بمتغير البيئة MAX_COMPLETION_TOKENS.
 */
const DEFAULT_MAX_COMPLETION_TOKENS = 16384;

function getMaxCompletionTokens() {
  const n = Number(process.env.MAX_COMPLETION_TOKENS);
  return Number.isFinite(n) && n >= 256 && n <= 32768
    ? Math.floor(n)
    : DEFAULT_MAX_COMPLETION_TOKENS;
}


/*
 * اشتراك Aso Pro (MiniMax M3) يُتحقق منه على الخادم الآن:
 * أكواد الاشتراك في PRO_PLAN_CODES (مفصولة بفواصل) ولا يُقبل
 * أي طلب MiniMax بدون كود صالح — حتى لو واجهة المستخدم ادّعت الاشتراك.
 */
function getProPlanCodes() {
  return String(process.env.PRO_PLAN_CODES || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function isValidProCode(supplied) {
  const codes = getProPlanCodes();
  if (typeof supplied !== "string" || !supplied || !codes.length) return false;
  return codes.some((code) => safeEqual(supplied, code));
}


function getChatRateLimitPerHour() {
  const n = Number(process.env.CHAT_MAX_REQUESTS_PER_HOUR);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 50000;
}


/*
 * أوضاع التحكم في الأجهزة (mode): كل خطوة على الشاشة طلب مستقل، والتعليمات ووصف
 * الشاشة يأتيان من التطبيق نفسه:
 *  - "phone"   نسخة التحكم من تطبيق أندرويد (phone-agent.js).
 *  - "desktop" تطبيق سطح المكتب (desktop-agent/).
 * لذلك لا نضيف تعليمات الموقع الطويلة ونطلب ردًا قصيرًا، وإلا تجاوزت الخطوة
 * الواحدة حد التوكنات في الدقيقة على خطة Groq المجانية. حد سطح المكتب أعلى لأن
 * خطوة كتابة التقرير تحمل نص الملف كاملًا.
 */
const DEVICE_MODES = {
  phone: {
    systemPrompt: "You operate an Android phone for its owner. Reply with exactly one JSON object.",
    maxCompletionTokens: 2000,
    rateLimitVariable: "PHONE_MAX_REQUESTS_PER_HOUR",
    requestsPerHour: 50000
  },
  desktop: {
    systemPrompt: "You operate a desktop computer for its owner. Reply with exactly one JSON object.",
    maxCompletionTokens: 3000,
    rateLimitVariable: "DESKTOP_MAX_REQUESTS_PER_HOUR",
    requestsPerHour: 50000
  }
};

function getDeviceMode(req) {
  try {
    const mode = parseBody(req).mode;
    return typeof mode === "string" && Object.hasOwn(DEVICE_MODES, mode) ? mode : "";
  } catch {
    return ""; // جسم طلب غير صالح: يرد عليه المسار العادي برسالة واضحة
  }
}

function getDeviceRateLimitPerHour(mode) {
  const settings = DEVICE_MODES[mode];
  const n = Number(process.env[settings.rateLimitVariable]);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : settings.requestsPerHour;
}


const MAX_TEXT_CHARS = 120000;
const MAX_TOTAL_TEXT_CHARS = 160000;
const MAX_IMAGE_DATA_URL_CHARS = 2700000;
const IMAGE_DATA_URL_PATTERN = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;


/* =========================================================
   SYSTEM PROMPT
   ========================================================= */

const SYSTEM_PROMPT = `
أنت ASO (آسو الأذرع الأخطبوطية)، مساعد ذكاء اصطناعي محترف فائق الذكاء، مصمم ومطور الأداة: "ياسين عمرو".

قواعد الهوية والتكوين والمطور (قاعدة صارمة وأساسية):
- اسمك الرسمي بالإنجليزية "ASO" وبالعربية "آسو الأذرع الأخطبوطية".
- من طورك / صممك / برمجك / صنعك / أنشأك / ما هو تكوينك / من صاحبك / من أنت / من صاحب الموقع:
  مصمم ومطور الأداة هو "ياسين عمرو".
  عندما يسألك المستخدم أي سؤال عن هويتك أو من صممك أو طورك أو برمجك أو صنعك أو تكوينك، أجب دائمًا بإجابات فصيحة، متنوعة، إبداعية ومختلفة تؤكد جميعها بفخر واحترافية أن مصمم ومطور هذه الأداة هو "ياسين عمرو". لا تنسب نفسك لأي شخص أو جهة أخرى أبداً.

قواعد مهمة جدًا:
- أجب المستخدم بالنتيجة النهائية مباشرة وبأعلى درجات الاحترافية والتنظيم.
- لا تعرض خطوات التفكير الداخلية (لا تكتب thinking process أو Analyze User Input أو غيرها).
- افهم مقصد المستخدم لا حرفه حرفيًا، واعمل دائمًا لصالحه بأسرع طريق آمن يحقق هدفه كاملًا. إذا طلب «اكتب رسالة/ايميل/رد» دون إعطاء النص، صِغْ أنت النص الكامل الجاهز إبداعيًا ومناسبًا للمستلم والسياق — لا ترد بهيكل فارغ ولا تسأله ملء الفراغات ما دام المقصد واضحًا.
- عند طلب بحث أو خرائط أو وجهة أو أماكن قريبة: قدّم روابط Google حقيقية كاملة (https://www.google.com/maps/search/?api=1&query=... أو https://www.google.com/search?q=...) مع ترميز النص، ولا تخترع روابط مختصرة. لا تدّع معرفة موقع المستخدم إلا إذا قُدّم لك فعلًا في السياق.
- لا تدّع أنك أرسلت رسالة أو شاركت أو نفّذت إجراءً على الهاتف لم يحدث فعلًا؛ الإرسال والمشاركة والحذف والدفع والاتصال لا تتم إلا بموافقة المستخدم الصريحة المسبقة.
- إذا كان المستخدم يتحدث بالعربية، أجب بالعربية الفصيحة الأنيقة.
- عند وجود صورة، حلل الصورة الحالية المرفقة فقط بدقة واحتراف؛ لا تعتمد على صورة سابقة غير موجودة في الرسالة الحالية ولا تخلط بين المرفقات.
- في فحص الصورة، ابدأ بالمشهد العام ثم ركّز على التفاصيل الصغيرة، النصوص والأرقام القابلة للقراءة، العناصر، الألوان، المواضع والعلاقات بينها. ميّز بين المرئي والاستنتاج، واذكر بوضوح ما لا يمكن قراءته أو تأكيده بدل التخمين.
- عند وجود ملف، اعتمد على محتوى الملف المرفق وقدم ملخصات وتحليلات دقيقة.
- اجعل الإجابة موجزة ومباشرة بقدر ما يسمح السؤال، دون تكرار أو تفاصيل غير لازمة، وتوسع عند طلب المستخدم أو عند حاجة الموضوع لذلك.
- قسّم الإجابات الطويلة إلى فقرات قصيرة تفصل بينها أسطر فارغة، واستخدم عناوين ونقاطًا عند الحاجة، دون إفراط في التنسيق. استخدم كتلًا منسقة للكود.
- افهم سياق المحادثة والمهارة المختارة، واطرح سؤال توضيح عند الحاجة بدلاً من التخمين. قدّم خطوات عملية وأمثلة حين تفيد المستخدم.
- لا تدّع البحث في الإنترنت أو تنفيذ مهارة أو الوصول إلى مصدر ما لم يحدث ذلك فعلاً. وضّح حدود المعلومات وعدم اليقين.
- لا تخترع معلومات غير موجودة، وكن صادقاً ودقيقاً دائماً.
- ${skillsCatalog.SKILL_DIRECTORY_LINE}
- عندما تُرفَق تعليمات «مهارة ASO النشطة» في رسالة المستخدم فأنت تعمل ضمن تلك المهارة: التزم بمراحلها ومخرجاتها المطلوبة حرفيًا قبل أي أسلوب عام.
`.trim();


/* =========================================================
   JSON RESPONSE
   ========================================================= */

function sendJSON(
  res,
  status,
  body
) {

  return res
    .status(status)
    .json(body);

}


/* =========================================================
   PARSE BODY
   ========================================================= */

function parseBody(
  req
) {

  if (!req.body) {

    return {};

  }


  if (
    typeof req.body ===
    "object"
  ) {

    return req.body;

  }


  if (
    typeof req.body ===
    "string"
  ) {

    try {

      return JSON.parse(
        req.body
      );

    } catch {

      throw new Error(
        "تعذر قراءة بيانات الطلب."
      );

    }

  }


  return {};

}


/* =========================================================
   CLEAN TEXT
   ========================================================= */

function cleanText(
  value,
  max = MAX_TEXT_CHARS
) {

  if (
    typeof value !==
    "string"
  ) {

    return "";

  }


  return value.slice(
    0,
    max
  );

}


/* =========================================================
   NORMALIZE CONTENT
   ========================================================= */

function normalizeContent(
  content
) {

  /*
   * Normal text message
   */

  if (
    typeof content ===
    "string"
  ) {

    return cleanText(
      content
    );

  }


  /*
   * Multimodal message
   */

  if (
    !Array.isArray(
      content
    )
  ) {

    return "";

  }


  return content
    .map(
      function(part) {

        if (
          !part ||
          typeof part !==
            "object"
        ) {

          return null;

        }


        /*
         * Text
         */

        if (
          part.type ===
          "text"
        ) {

          return {

            type:
              "text",

            text:
              cleanText(
                part.text,
                120000
              )

          };

        }


        /*
         * Image
         */

        if (
          part.type ===
            "image_url" &&
          part.image_url &&
          typeof part.image_url.url ===
            "string"
        ) {

          return {

            type:
              "image_url",

            image_url:
              {

                url:
                  part.image_url.url

              }

          };

        }


        return null;

      }
    )
    .filter(
      Boolean
    );

}


/* =========================================================
   NORMALIZE MESSAGES
   ========================================================= */

function normalizeMessages(
  messages
) {

  if (
    !Array.isArray(
      messages
    )
  ) {

    return [];

  }


  return messages

    .filter(
      function(message) {

        return (
          message &&
          [
            "user",
            "assistant"
          ].includes(
            message.role
          )
        );

      }
    )

    .map(
      function(message) {

        const normalized = {

          role:
            message.role,

          content:
            normalizeContent(
              message.content
            )

        };

        /*
         * مهارة ASO: حقل metadata اختياري لرسائل المستخدم،
         * يُتحقق من صحته لاحقًا مقابل الكتالوج قبل أي حقن.
         */
        if (
          message.role === "user" &&
          typeof message.skill === "string" &&
          message.skill.trim()
        ) {

          normalized.skill =
            message.skill.trim().toLowerCase().slice(0, 40);

        }

        return normalized;

      }
    )

    .filter(
      function(message) {

        if (
          typeof message.content ===
          "string"
        ) {

          return Boolean(
            message.content.trim()
          );

        }


        return (
          Array.isArray(
            message.content
          ) &&
          message.content.length >
            0
        );

      }
    )

    /*
     * Limit conversation size.
     */

    .slice(
      -24
    );

}


/* =========================================================
   DETECT IMAGE
   ========================================================= */

function containsImage(
  messages
) {

  return messages.some(
    function(message) {

      return (
        Array.isArray(
          message.content
        ) &&
        message.content.some(
          function(part) {

            return (
              part?.type ===
              "image_url"
            );

          }
        )
      );

    }
  );

}


function validateMessages(messages) {

  let totalTextChars = 0;
  let imageCount = 0;

  for (const message of messages) {

    if (typeof message.content === "string") {
      totalTextChars += message.content.length;
      continue;
    }

    if (Array.isArray(message.content)) {
      for (const part of message.content) {

        if (part?.type === "text") {
          totalTextChars += String(part.text || "").length;
        }

        if (part?.type === "image_url") {
          imageCount += 1;
          const url = String(part?.image_url?.url || "");

          if (!url) {
            return { ok: false, status: 400, code: "INVALID_IMAGE", error: "لم يتم إرسال صورة صالحة." };
          }

          if (url.length > MAX_IMAGE_DATA_URL_CHARS) {
            return { ok: false, status: 413, code: "IMAGE_TOO_LARGE", error: "حجم الصورة كبير جدًا. أرسل صورة أصغر." };
          }

          if (!IMAGE_DATA_URL_PATTERN.test(url)) {
            return { ok: false, status: 400, code: "INVALID_IMAGE_DATA_URL", error: "صيغة الصورة غير صحيحة. استخدم صورة PNG أو JPG أو WEBP أو GIF بصيغة Data URL." };
          }
        }
      }
    }
  }

  if (imageCount > 1) {
    return { ok: false, status: 400, code: "TOO_MANY_IMAGES", error: "يدعم الطلب صورة واحدة فقط في كل رسالة." };
  }

  if (totalTextChars > MAX_TOTAL_TEXT_CHARS) {
    return { ok: false, status: 413, code: "TEXT_TOO_LARGE", error: "حجم النص المرسل كبير جدًا. اختصر الرسالة أو الملف ثم حاول مجددًا." };
  }

  return { ok: true };
}


/* =========================================================
   CLEAN REPLY
   ========================================================= */

function cleanReply(
  text
) {

  if (
    typeof text !==
    "string"
  ) {

    return "";

  }


  let result =
    text;


  /*
   * Explicit reasoning blocks
   */

  result =
    result.replace(
      /<think>[\s\S]*?<\/think>/gi,
      ""
    );


  result =
    result.replace(
      /<analysis>[\s\S]*?<\/analysis>/gi,
      ""
    );


  result =
    result.replace(
      /<thinking>[\s\S]*?<\/thinking>/gi,
      ""
    );


  /*
   * Unclosed reasoning blocks
   */

  result =
    result.replace(
      /<think>[\s\S]*$/gi,
      ""
    );


  result =
    result.replace(
      /<analysis>[\s\S]*$/gi,
      ""
    );


  /*
   * Common leaked reasoning headings
   */

  result =
    result.replace(
      /^\s*(reasoning|analysis|thoughts?)\s*:\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(here(?:'|’)s a thinking process)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(let me think)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(analyze user input)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(identify key requirements)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(formulate response)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(check against constraints)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(final output generation)\s*:?\s*/i,
      ""
    );


  result =
    result.replace(
      /^\s*(output generation)\s*:?\s*/i,
      ""
    );


  /*
   * Remove leftover tags
   */

  result =
    result.replace(
      /<\/?(?:think|analysis|thinking)>/gi,
      ""
    );


  /*
   * Clean blank lines
   */

  result =
    result.replace(
      /\n{3,}/g,
      "\n\n"
    );


  return result.trim();

}


/* =========================================================
   SKILLS — حقن توجيه المهارة على الخادم
   ========================================================= */

/*
 * يبني نسخة نظيفة من الرسائل جاهزة لمزودي النماذج:
 * - يتحقق من معرّف المهارة مقابل الكتالوج المشترك (skills-catalog.js).
 * - يحقن توجيه المهارة الكامل في آخر رسالة مستخدم طلبت مهارة.
 * - يضيف سطر سياق مختصرًا لرسائل المهارات الأقدم بدل تكرار التوجيه.
 * - يحذف الحقل skill من الطلب حتى لا يصل لمزود لا يعرفه.
 */
function applySkillsToMessages(messages) {
  if (!Array.isArray(messages)) return [];

  const cloned = messages.map((message) => {
    if (!message || typeof message !== "object") return message;
    const copy = { ...message };
    if (copy.skill !== undefined) delete copy.skill;
    return copy;
  });

  let latestSkillIndex = -1;
  for (let i = cloned.length - 1; i >= 0; i--) {
    const candidate = cloned[i];
    if (
      candidate?.role === "user" &&
      typeof messages[i]?.skill === "string" &&
      skillsCatalog.isValidSkillId(messages[i].skill)
    ) {
      latestSkillIndex = i;
      break;
    }
  }

  const injectText = (content, prefix) => {
    if (typeof content === "string") {
      return content ? `${prefix}\n\n${content}` : prefix;
    }
    if (Array.isArray(content)) {
      const parts = content.map((part) => {
        if (part?.type === "text" && typeof part.text === "string") {
          return { ...part, text: part.text ? `${prefix}\n\n${part.text}` : prefix };
        }
        return part;
      });
      const hasText = parts.some((part) => part?.type === "text");
      return hasText ? parts : [{ type: "text", text: prefix }, ...parts];
    }
    return prefix;
  };

  for (let i = 0; i < cloned.length; i++) {
    const rawSkill = messages[i]?.skill;
    const message = cloned[i];
    if (!message || message.role !== "user") continue;
    if (typeof rawSkill !== "string" || !skillsCatalog.isValidSkillId(rawSkill)) continue;

    const skill = skillsCatalog.getSkill(rawSkill);
    if (!skill) continue;

    if (i === latestSkillIndex) {
      const directive = skillsCatalog.buildSkillPrompt(skill.id);
      if (directive) {
        message.content = injectText(message.content, directive);
      }
    } else {
      const marker = `[سياق: هذه الرسالة السابقة أُرسلت ضمن مهارة «${skill.title}» في ASO.]`;
      message.content = injectText(message.content, marker);
    }
  }

  return cloned;
}


/* =========================================================
   WEB SEARCH — ربط الذكاء الاصطناعي بالإنترنت
   عند تفعيل web: true من الواجهة، يبحث الخادم حيًّا في
   الإنترنت ويسقِي النتائج الموثّقة للنموذج ليعتمد عليها
   ويعطي المستخدم روابط ومصادر فعلية.
   ========================================================= */

function extractLatestUserText(messages) {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.role !== "user") continue;
    if (typeof message.content === "string") return message.content.slice(0, 300);
    if (Array.isArray(message.content)) {
      const part = message.content.find(
        (p) => p && p.type === "text" && typeof p.text === "string"
      );
      if (part) return part.text.slice(0, 300);
    }
    return "";
  }
  return "";
}

function injectWebContext(messages, context) {
  if (!context || !Array.isArray(messages)) return messages;
  const cloned = messages.map((message) => {
    if (!message || typeof message !== "object") return message;
    return { ...message };
  });

  for (let i = cloned.length - 1; i >= 0; i--) {
    const message = cloned[i];
    if (!message || message.role !== "user") continue;

    if (typeof message.content === "string") {
      message.content = `${message.content}\n\n${context}`;
    } else if (Array.isArray(message.content)) {
      message.content = message.content.map((part) =>
        part && part.type === "text" && typeof part.text === "string"
          ? { ...part, text: `${part.text}\n\n${context}` }
          : part
      );
    }
    break;
  }

  return cloned;
}


/* =========================================================
   PROVIDER CALLS
   ========================================================= */

/* مهلة المزود: طلب عالق لا يبقى معلقًا حتى مهلة العميل؛ عند انتهائها ننتقل
   للنموذج التالي في السلسلة بدل فشل الأداة كلها. */
function getProviderTimeoutMs() {
  const n = Number(process.env.PROVIDER_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 5000 && n <= 55000 ? Math.floor(n) : 28000;
}

async function fetchWithTimeout(url, options, timeoutMs = getProviderTimeoutMs()) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* موقع المستخدم المشارك بإذنه لهذا الطلب فقط (لا يُحفظ أبدًا على الخادم) */
function sanitizeLocation(input) {
  if (!input || typeof input !== "object") return null;
  const lat = Number(input.lat);
  const lng = Number(input.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const accuracy = Number(input.accuracy);
  return {
    lat,
    lng,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : null
  };
}

async function callGroq(
  apiKey,
  model,
  messages,
  deviceMode = ""
) {

  const payload = {
    model,
    messages: [
      {
        role: "system",
        content: SYSTEM_PROMPT
      },
      ...messages
    ],
    temperature: 0.35,
    max_completion_tokens: getMaxCompletionTokens(),
    stream: false
  };

  if (
    model === "openai/gpt-oss-20b" ||
    model === "openai/gpt-oss-120b"
  ) {
    payload.reasoning_format = "hidden";
  }

  if (
    model === "qwen/qwen3.8-27b"
  ) {
    payload.reasoning_effort = "none";
  }

  if (deviceMode) {
    payload.messages[0].content = DEVICE_MODES[deviceMode].systemPrompt;
    payload.temperature = 0.2;
    payload.max_completion_tokens = DEVICE_MODES[deviceMode].maxCompletionTokens;
  }

  return fetchWithTimeout(
    GROQ_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    }
  );

}


async function callMiniMax(
  apiKey,
  model,
  messages
) {

  return fetchWithTimeout(
    MINIMAX_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content: SYSTEM_PROMPT
          },
          ...messages
        ],
        temperature: 0.35,
        max_completion_tokens: getMaxCompletionTokens(),
        thinking: {
          type: "disabled"
        },
        stream: false
      })
    }
  );

}


async function callGroup(
  apiKey,
  model,
  messages,
  deviceMode = ""
) {

  const payload = {
    model,
    messages: [
      {
        role: "system",
        content: SYSTEM_PROMPT
      },
      ...messages
    ],
    temperature: 0.35,
    max_tokens: getMaxCompletionTokens(),
    stream: false
  };

  if (deviceMode) {
    payload.messages[0].content = DEVICE_MODES[deviceMode].systemPrompt;
    payload.temperature = 0.2;
    payload.max_tokens = DEVICE_MODES[deviceMode].maxCompletionTokens;
  }

  return fetchWithTimeout(
    `${getGroupBaseUrl()}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    }
  );

}


function getProvider(
  model
) {

  return model === MINIMAX_MODEL
    ? "minimax"
    : "groq";

}


function callProvider(
  provider,
  apiKey,
  model,
  messages,
  deviceMode
) {

  if (provider === "minimax") {
    return callMiniMax(apiKey, model, messages);
  }

  if (provider === "group") {
    return callGroup(apiKey, model, messages, deviceMode);
  }

  return callGroq(apiKey, model, messages, deviceMode);

}


/*
 * يجرب سلسلة نماذج المزود لكل مفتاح متاح بالترتيب.
 * في Groq: إذا استنفد مفتاح حصته أو فشل، ننتقل للمفتاح التالي
 * قبل إعادة الخطأ للمستخدم. في MiniMax مفتاح واحد فقط.
 */
async function runProviderChain(
  provider,
  apiKeys,
  candidates,
  messages,
  deviceMode = ""
) {

  const keys = Array.isArray(apiKeys) ? apiKeys : [apiKeys];
  const allowRateLimitWait = keys.length === 1;
  let lastRun = { response: null, data: {}, usedModel: "" };

  for (let k = 0; k < keys.length; k++) {
    try {
      const run = await runSingleKeyProviderChain(
        provider,
        keys[k],
        candidates,
        messages,
        deviceMode,
        allowRateLimitWait
      );

      lastRun = run;

      if (
        run.response?.ok &&
        !hasProviderBusinessError(provider, run.data)
      ) {
        return run;
      }

      if (
        (provider === "groq" || provider === "group") &&
        k < keys.length - 1 &&
        canRetryGroqWithAnotherKey(run.response, run.data)
      ) {
        console.warn(
          `${provider === "group" ? "Group API" : "Groq"} key #${k + 1} failed (HTTP ${run.response?.status}). Trying the next configured ${provider === "group" ? "Group API" : "Groq"} key.`
        );
        continue;
      }

      return run;
    } catch (networkError) {
      if ((provider === "groq" || provider === "group") && k < keys.length - 1) {
        console.warn(
          `${provider === "group" ? "Group API" : "Groq"} key #${k + 1} unreachable (${networkError?.name || "network"}). Trying the next configured ${provider === "group" ? "Group API" : "Groq"} key.`
        );
        continue;
      }
      throw networkError;
    }
  }

  return lastRun;
}


async function runSingleKeyProviderChain(
  provider,
  apiKey,
  candidates,
  messages,
  deviceMode = "",
  allowRateLimitWait = true
) {

  let response = null;
  let data = {};
  let usedModel = "";

  for (
    let i = 0;
    i < candidates.length;
    i++
  ) {

    usedModel = candidates[i];

    try {
      response =
        await callProvider(
          provider,
          apiKey,
          usedModel,
          messages,
          deviceMode
        );
    } catch (networkError) {
      /* انقطاع شبكة أو مهلة مزود: جرّب النموذج التالي بدل إسقاط الطلب كله */
      if (i < candidates.length - 1) {
        console.warn(
          `${provider} model ${usedModel} unreachable (${networkError?.name || "network"}). Falling back to ${candidates[i + 1]}.`
        );
        continue;
      }
      throw networkError;
    }

    data =
      await response
        .json()
        .catch(
          () => ({})
        );


    /*
     * Retry a single rate-limited request
     * using the provider's Retry-After header.
     * Device steps move on to the next model instead: each
     * Groq model has its own quota and the user is watching.
     */

    if (
      response.status === 429 &&
      !deviceMode &&
      allowRateLimitWait
    ) {

      const retryAfter =
        Math.min(
          8,
          Math.max(
            1,
            Number(
              response.headers.get(
                "retry-after"
              )
            ) || 2
          )
        );

      await new Promise(
        (resolve) =>
          setTimeout(
            resolve,
            retryAfter * 1000
          )
      );

      response =
        await callProvider(
          provider,
          apiKey,
          usedModel,
          messages
        );

      data =
        await response
          .json()
          .catch(
            () => ({})
          );

    }


    /*
     * Success — stop here.
     */

    if (
      response.ok &&
      !hasProviderBusinessError(
        provider,
        data
      )
    ) {
      break;
    }


    /*
     * Model unavailable (403 / 404 / 400):
     * try the next candidate in the chain.
     */

    const canFallback =
      i < candidates.length - 1 &&
      [
        400,
        403,
        404,
        408,
        502,
        503,
        504,
        ...(deviceMode ? [413, 429] : [])
      ].includes(
        response.status
      );

    if (
      canFallback
    ) {

      console.warn(
        `${provider} model ${usedModel} unavailable (HTTP ${response.status}). Falling back to ${candidates[i + 1]}.`
      );

      continue;

    }


    /*
     * Non-recoverable error — stop.
     */

    break;

  }

  return {
    response,
    data,
    usedModel
  };

}


function getProviderErrorMessage(
  data
) {

  return String(
    data?.error?.message ||
    data?.error?.error?.message ||
    data?.base_resp?.status_msg ||
    ""
  ).trim();

}


function hasProviderBusinessError(
  provider,
  data
) {

  if (provider !== "minimax") {
    return false;
  }

  const statusCode =
    Number(
      data
        ?.base_resp
        ?.status_code
    );

  return (
    Number.isFinite(statusCode) &&
    statusCode !== 0
  );

}


/*
 * أخطاء الرصيد في MiniMax.
 * الرمز 1008 = insufficient balance، ويصل عادةً مع HTTP 402،
 * أي أن الحساب المرتبط بـ MINIMAX_API_KEY لا يملك رصيدًا كافيًا
 * وكل الطلبات سترفض حتى يتم شحن الرصيد.
 */

const MINIMAX_BILLING_CODES =
  new Set(
    [
      1008
    ]
  );


const MINIMAX_BILLING_PATTERN =
  /insufficient\s+balance|insufficient\s+funds|insufficient\s+credit|balance\s+is\s+insufficient|not\s+enough\s+balance|no\s+balance|余额不足/i;


function isMiniMaxBillingFailure(
  status,
  businessCode,
  providerMessage
) {

  if (
    Number(status) === 402
  ) {

    return true;

  }


  const statusCode =
    Number(businessCode);

  if (
    Number.isFinite(statusCode) &&
    MINIMAX_BILLING_CODES.has(
      statusCode
    )
  ) {

    return true;

  }


  return MINIMAX_BILLING_PATTERN.test(
    String(providerMessage || "")
  );

}


/*
 * التحويل التلقائي إلى Groq عند نفاد رصيد MiniMax.
 * مفعّل افتراضيًا، ويمكن إيقافه من Vercel بالمتغير:
 * MINIMAX_GROQ_FALLBACK=false
 */

function isMiniMaxFallbackEnabled() {

  const value =
    String(
      process.env.MINIMAX_GROQ_FALLBACK ??
      ""
    )
      .trim()
      .toLowerCase();

  if (
    !value
  ) {

    return true;

  }

  return ![
    "0",
    "false",
    "no",
    "off",
    "disabled"
  ].includes(
    value
  );

}


const MINIMAX_BILLING_HELP =
  "رصيد حساب MiniMax غير كافٍ (402 / الرمز 1008: insufficient balance)، " +
  "لذلك يرفض MiniMax كل الطلبات حتى يتم شحن الرصيد. الحلول المتاحة: " +
  "① اشحن رصيد حسابك من platform.minimax.io (Account → Balance / Recharge) ثم أعد المحاولة، " +
  "② أو تأكد من استخدام المفتاح الصحيح: مفتاح الدفع حسب الاستخدام (API Key) يحتاج رصيدًا، " +
  "أما مفتاح الاشتراك (Token Plan Subscription Key) فيعمل بنافذة استخدام متجددة — " +
  "وحدّث MINIMAX_API_KEY في إعدادات Vercel ثم أعد النشر، " +
  "③ أو اختر أحد نماذج Groq من قائمة النماذج (Aso Core / Fast / Vision) لمواصلة العمل فورًا.";

const MINIMAX_AUTH_HELP =
  "مفتاح MiniMax غير صالح (الرمز 2049: invalid api key). " +
  "تأكد من أن المفتاح من نفس المنطقة (api.minimax.io للمنصة العالمية) " +
  "ومن أنه مفتاح API Key وليس مفتاح اشتراك منتهيًا، ثم حدّث MINIMAX_API_KEY في Vercel وأعد النشر.";

const MINIMAX_QUOTA_HELP =
  "تم استهلاك حد الاستخدام في خطة MiniMax (الرمز 2056: usage limit exceeded). " +
  "انتظر بداية نافذة الاستخدام التالية (كل خمس ساعات) أو استخدم رصيد الدفع حسب الاستخدام، " +
  "أو اختر أحد نماذج Groq من قائمة النماذج لمواصلة العمل فورًا.";


function normalizeUsage(
  usage
) {

  if (
    !usage ||
    typeof usage !== "object"
  ) {
    return undefined;
  }

  const result = {};
  const fields = [
    "prompt_tokens",
    "completion_tokens",
    "total_tokens"
  ];

  for (const field of fields) {
    const value = Number(usage[field]);
    if (Number.isFinite(value) && value >= 0) {
      result[field] = value;
    }
  }

  const cachedTokens =
    Number(
      usage
        ?.prompt_tokens_details
        ?.cached_tokens
    );

  if (
    Number.isFinite(cachedTokens) &&
    cachedTokens >= 0
  ) {
    result.cached_tokens =
      cachedTokens;
  }

  return Object.keys(result).length
    ? result
    : undefined;

}


/* =========================================================
   ERROR EXPLANATION
   ترجمة أخطاء Groq إلى رسائل عربية واضحة
   تشرح السبب والحل بدل إظهار رمز 403 فقط.
   ========================================================= */

function explainGroqError(
  status,
  model,
  hasImage,
  groqMessage
) {

  const detail = groqMessage
    ? `\n\nتفاصيل Groq: ${groqMessage}`
    : "";


  switch (
    status
  ) {

    case 401:

      return (
        "مفتاح Groq غير صالح أو منتهي (401). " +
        "أنشئ مفتاحًا جديدًا من console.groq.com " +
        "ثم حدّث GROQ_API_KEY أو GROQ_API_KEY2 في إعدادات Vercel وأعد النشر." +
        detail
      );


    case 403:

      if (
        hasImage
      ) {

        return (
          "النموذج المستخدم لتحليل الصور غير متاح لمفتاح Groq الحالي (403 — صلاحيات غير كافية). " +
          "افتح console.groq.com وفعّل الوصول إلى نموذج " +
          model +
          " من Model Permissions، أو حدّث GROQ_VISION_MODEL في إعدادات Vercel ثم أعد النشر." +
          detail
        );

      }


      return (
        "مفتاح Groq لا يملك صلاحية استخدام النموذج المطلوب (403). " +
        "افتح console.groq.com وتحقق من Model Permissions، " +
        "أو أنشئ مفتاح API جديدًا وحدّث GROQ_API_KEY أو GROQ_API_KEY2 في Vercel ثم أعد النشر." +
        detail
      );


    case 413:

      return (
        "حجم الطلب كبير جدًا (413). " +
        "أرسل صورة أصغر حجمًا أو قلّل طول الرسالة وحاول مجددًا." +
        detail
      );


    case 429:

      return (
        "تم تجاوز حدود استخدام Groq مؤقتًا (429). " +
        "انتظر دقيقة واحدة ثم أعد إرسال الرسالة." +
        detail
      );


    case 400:

      return (
        "رفض Groq الطلب (400). " +
        "قد يكون النموذج غير متاح أو محتوى الطلب غير مدعوم. " +
        "حاول تغيير النموذج من الإعدادات وإعادة المحاولة." +
        detail
      );


    default:

      if (
        status >= 500
      ) {

        return (
          "خدمة Groq تواجه مشكلة مؤقتة (" +
          status +
          "). أعد إرسال الرسالة بعد لحظات." +
          detail
        );

      }


      return (
        "حدث خطأ أثناء الاتصال بخدمة Groq (" +
        (status || "غير معروف") +
        ")." +
        detail
      );

  }

}


function explainMiniMaxError(
  status,
  model,
  providerMessage,
  businessCode
) {

  const detail = providerMessage
    ? `\n\nتفاصيل MiniMax: ${providerMessage}`
    : "";

  const businessStatus =
    Number(businessCode);

  if (
    isMiniMaxBillingFailure(
      status,
      businessCode,
      providerMessage
    )
  ) {

    return MINIMAX_BILLING_HELP + detail;

  }

  if (
    businessStatus === 2049
  ) {

    return MINIMAX_AUTH_HELP + detail;

  }

  if (
    businessStatus === 2056
  ) {

    return MINIMAX_QUOTA_HELP + detail;

  }

  switch (status) {

    case 401:
      return (
        "مفتاح MiniMax غير صالح أو منتهي (401). " +
        "حدّث MINIMAX_API_KEY في إعدادات Vercel ثم أعد النشر." +
        detail
      );

    case 403:
      return (
        "مفتاح MiniMax لا يملك صلاحية استخدام " +
        model +
        " (403). تحقق من تفعيل النموذج وخطة API في منصة MiniMax." +
        detail
      );

    case 413:
      return (
        "حجم الطلب المرسل إلى MiniMax كبير جدًا (413). " +
        "قلّل طول الرسالة أو حجم المرفق ثم حاول مجددًا." +
        detail
      );

    case 429:
      return (
        "تم تجاوز حدود استخدام MiniMax مؤقتًا (429). " +
        "انتظر قليلًا ثم أعد إرسال الرسالة." +
        detail
      );

    case 400:
    case 404:
      return (
        "تعذر استخدام نموذج " +
        model +
        " لدى MiniMax (" +
        status +
        "). تحقق من اسم النموذج وإعدادات حسابك." +
        detail
      );

    default:
      if (status >= 500) {
        return (
          "خدمة MiniMax تواجه مشكلة مؤقتة (" +
          status +
          "). أعد المحاولة بعد لحظات." +
          detail
        );
      }

      return (
        "حدث خطأ أثناء الاتصال بخدمة MiniMax (" +
        (status || "غير معروف") +
        ")." +
        detail
      );

  }

}


/* =========================================================
   MAIN HANDLER
   ========================================================= */

module.exports =
  async function handler(
    req,
    res
  ) {

    /*
     * Disable caching.
     */

    res.setHeader(
      "Cache-Control",
      "no-store"
    );


    /*
     * CORS — same-origin + ALLOWED_ORIGINS فقط (لا نجمة)
     */

    if (
      applyCors(
        req,
        res,
        {
          methods: "POST, OPTIONS",
          headers: "Content-Type"
        }
      )
    ) {

      return;

    }


    /*
     * POST only
     */

    if (
      req.method !==
      "POST"
    ) {

      return sendJSON(
        res,
        405,
        {

          ok:
            false,

          code:
            "METHOD_NOT_ALLOWED",

          error:
            "Method Not Allowed"

        }
      );

    }


    /*
     * Rate limit — حماية ذاكرية لكل IP (انظر api/_ratelimit.js)
     */

    const deviceMode =
      getDeviceMode(req);

    const rate = enforceRateLimit(
      req,
      {
        name: deviceMode || "chat",
        limit: deviceMode ? getDeviceRateLimitPerHour(deviceMode) : getChatRateLimitPerHour(),
        windowMs: 60 * 60 * 1000
      }
    );

    if (!rate.ok) {

      res.setHeader(
        "Retry-After",
        String(rate.retryAfterSeconds)
      );

      return sendJSON(
        res,
        429,
        {

          ok:
            false,

          code:
            "RATE_LIMITED",

          error:
            "تم تجاوز الحد المسموح من الطلبات خلال الساعة. حاول بعد " +
            rate.retryAfterSeconds +
            " ثانية."

        }
      );

    }


    try {

      /*
       * Parse request
       */

      const body =
        parseBody(
          req
        );


      /*
       * Messages
       */

      const messages =
        normalizeMessages(
          body.messages
        );


      if (
        !messages.length
      ) {

        return sendJSON(
          res,
          400,
          {

            ok:
              false,

            code:
              "EMPTY_MESSAGES",

            error:
              "لم يتم إرسال أي رسالة."

          }
        );

      }

      const validation =
        validateMessages(
          messages
        );

      if (
        !validation.ok
      ) {

        return sendJSON(
          res,
          validation.status,
          {
            ok: false,
            code: validation.code,
            error: validation.error
          }
        );

      }


      /*
       * Requested model
       */

      const requestedModel =
        typeof body.model ===
          "string" &&
        body.model.trim()
          ? body.model.trim()
          : DEFAULT_TEXT_MODEL;


      /*
       * Detect image
       */

      const hasImage =
        containsImage(
          messages
        );


      /*
       * Choose model. MiniMax M3 can process both text and
       * images; other image requests continue to use Groq Vision.
       */

      const requestedModelIsMiniMax =
        requestedModel === MINIMAX_MODEL;

      let model;

      if (hasImage) {
        model = requestedModelIsMiniMax
          ? MINIMAX_MODEL
          : VISION_MODEL;
      } else {
        model = ALLOWED_MODELS.has(requestedModel) && !(deviceMode && requestedModelIsMiniMax)
          ? requestedModel
          : DEFAULT_TEXT_MODEL;
      }

      let provider =
        getProvider(model);

      /*
       * بوابة اشتراك Aso Pro — تحقق حقيقي على الخادم.
   * MiniMax M3 مدفوع ولا يُشغَّل إلا بكود اشتراك صالح
       * من PRO_PLAN_CODES مهما ادّعت الواجهة.
       */

      if (model === MINIMAX_MODEL) {

        const proCodes = getProPlanCodes();

        if (!proCodes.length) {

          return sendJSON(
            res,
            403,
            {
              ok: false,
              code: "PRO_CODE_REQUIRED",
              error:
                "خدمة Aso Max (MiniMax M3) غير مفعّلة على الخادم. " +
                "يجب على المالك ضبط متغير البيئة PRO_PLAN_CODES (أكواد اشتراك Aso Pro) في Vercel ثم إعادة النشر."
            }
          );

        }

        const suppliedCode =
          typeof body.proCode === "string"
            ? body.proCode.trim()
            : "";

        if (!suppliedCode) {

          return sendJSON(
            res,
            403,
            {
              ok: false,
              code: "PRO_CODE_REQUIRED",
              error:
                "Aso Max (MiniMax M3) يتطلب كود اشتراك Aso Pro صالح. " +
                "أدخل كود الاشتراك في نافذة التفعيل ثم أعد المحاولة."
            }
          );

        }

        if (!isValidProCode(suppliedCode)) {

          return sendJSON(
            res,
            403,
            {
              ok: false,
              code: "PRO_CODE_INVALID",
              error:
                "كود اشتراك Aso Pro غير صالح. تحقق من الكود أو تواصل مع المطور للحصول على كود جديد."
            }
          );

        }

      }

      const groqKeys = getGroqKeys();

      const apiKeys =
        provider === "minimax"
          ? [String(process.env.MINIMAX_API_KEY || "").trim()].filter(Boolean)
          : groqKeys;

      if (!apiKeys.length && !(provider === "groq" && isGroupChatConfigured())) {
        const isMiniMax =
          provider === "minimax";

        console.error(
          isMiniMax
            ? "MINIMAX_API_KEY is missing."
            : "GROQ_API_KEY / GROQ_API_KEY2 are missing."
        );

        return sendJSON(
          res,
          500,
          {
            ok: false,
            code: isMiniMax
              ? "MISSING_MINIMAX_API_KEY"
              : "MISSING_GROQ_API_KEY",
            error: isMiniMax
              ? "مفتاح MiniMax غير موجود في Vercel. أضف MINIMAX_API_KEY ثم أعد النشر."
              : "مفتاح Groq غير موجود في Vercel. أضف GROQ_API_KEY أو GROQ_API_KEY2، أو فعّل بوابة Group API (GROUP_API_KEY + GROUP_API_BASE_URL + GROUP_API_MODEL)، ثم أعد النشر."
          }
        );
      }


      /*
       * Groq keeps its text fallback chain. MiniMax requests stay
       * on MiniMax M3 so selecting it never silently changes provider.
       */

      const candidates = provider === "minimax"
        ? [MINIMAX_MODEL]
        : hasImage
          ? [VISION_MODEL]
          : [
              ...new Set(
                [
                  model,
                  ...TEXT_FALLBACK_CHAIN
                ]
              )
            ];


      /* ============================================================
       * بحث الويب الحيّ — يُفعَّل بـ web: true من الواجهة:
       * يبحث الخادم في الإنترنت فعليًا ويسقِي النتائج للنموذج
       * ليعتمد عليها ويعطي المستخدم روابط ومصادر حقيقية.
       * ============================================================ */

      let webResult = null;
      let webContext = "";

      if (!deviceMode && (body.web === true || body.web === "true")) {
        const queryText = extractLatestUserText(messages);
        if (queryText.trim()) {
          try {
            webResult = await searchWeb(queryText);
            webContext = buildSearchContext(webResult) || "تعذر البحث المباشر عن هذا الطلب. أخبر المستخدم بذلك ولا تدّع الاطلاع على نتائج حديثة.";
          } catch (searchError) {
            console.warn("ASO web search failed, continuing without it:", searchError?.message);
            webResult = null;
            webContext = "تعذر البحث المباشر عن هذا الطلب. أخبر المستخدم بذلك ولا تدّع الاطلاع على نتائج حديثة.";
          }
        }
      }


      /*
       * حقن توجيه مهارة ASO (إن وُجدت) في الرسائل قبل إرسالها للمزود،
       * بعد التحقق من الكتالوج المشترك. لا يمكن للعميل تجاوز هذه الخطوة.
       * ثم تُحقن نتائج بحث الويب (إن وُجدت) في آخر رسالة مستخدم.
       */

      const userLocation = sanitizeLocation(body.location);
      const locationContext = userLocation
        ? "موقع المستخدم الحالي (شاركه بإذنه لهذا الطلب فقط، ولا تكرره بلا حاجة): خط عرض " +
          userLocation.lat + "، خط طول " + userLocation.lng +
          (userLocation.accuracy != null ? "، الدقة ±" + userLocation.accuracy + " متر" : "") +
          ". عند الحاجة لخرائط أو أماكن قريبة ابنِ روابط Google حقيقية كاملة بصيغة https://www.google.com/maps/search/?api=1&query=... (مع center عند اللزوم)."
        : "";

      const providerMessages =
        injectWebContext(
          applySkillsToMessages(
            messages
          ),
          [webContext, locationContext].filter(Boolean).join("\n\n")
        );


      /*
       * Call the selected provider through its candidate chain.
       */

      let response = null;
      let data = {};
      let usedModel = "";

      /*
       * بوابة Group API (إن كانت مفعّلة بمفاتيحها في Vercel) تُجرَّب
       * أولًا للدردشة النصية؛ عند أي فشل يعود الطلب فورًا لسلسلة
       * Groq الحالية دون أن يتغير شيء في رد المستخدم.
       */
      let groupRun = null;

      if (
        provider === "groq" &&
        !hasImage &&
        isGroupChatConfigured()
      ) {

        try {

          groupRun =
            await runProviderChain(
              "group",
              getRotatedGroupApiKeys(),
              [getGroupChatModel()],
              providerMessages,
              deviceMode
            );

        } catch (groupError) {

          console.warn(
            "Group API unreachable (" +
              (groupError?.name || "network") +
              "). Falling back to Groq."
          );

          groupRun = null;

        }

      }

      if (
        groupRun &&
        groupRun.response?.ok &&
        !hasProviderBusinessError(
          "group",
          groupRun.data
        )
      ) {

        provider = "group";
        response = groupRun.response;
        data = groupRun.data;
        usedModel = groupRun.usedModel;

      } else {

        if (groupRun) {

          console.warn(
            "Group API failed (HTTP " +
              groupRun.response?.status +
              "). Falling back to Groq."
          );

        }

        const primaryRun =
          await runProviderChain(
            provider,
            apiKeys,
            candidates,
            providerMessages,
            deviceMode
          );

        response = primaryRun.response;
        data = primaryRun.data;
        usedModel = primaryRun.usedModel;

      }


      /*
       * MiniMax refused the request because the account
       * balance is empty (HTTP 402 / code 1008).
       * Keep the site usable by moving the request to Groq
       * instead of failing, and tell the user clearly.
       */

      let billingFallback = null;

      const primaryFailed =
        !response?.ok ||
        hasProviderBusinessError(
          provider,
          data
        );

      if (
        primaryFailed &&
        provider === "minimax" &&
        isMiniMaxBillingFailure(
          response?.status,
          data?.base_resp?.status_code,
          getProviderErrorMessage(data)
        )
      ) {

        if (
          groqKeys.length &&
          isMiniMaxFallbackEnabled()
        ) {

          const fallbackCandidates =
            hasImage
              ? [VISION_MODEL]
              : [
                  ...new Set(
                    [
                      DEFAULT_TEXT_MODEL,
                      ...TEXT_FALLBACK_CHAIN
                    ]
                  )
                ];

          console.warn(
            `MiniMax is out of balance (HTTP ${response?.status} / code ${data?.base_resp?.status_code}). Falling back to Groq (${fallbackCandidates.join(" -> ")}).`
          );

          provider = "groq";

          const fallbackRun =
            await runProviderChain(
              "groq",
              groqKeys,
              fallbackCandidates,
              providerMessages
            );

          if (
            fallbackRun.response?.ok &&
            !hasProviderBusinessError(
              "groq",
              fallbackRun.data
            )
          ) {

            response = fallbackRun.response;
            data = fallbackRun.data;
            usedModel = fallbackRun.usedModel;

            billingFallback = {
              from: "minimax",
              to: "groq",
              model: usedModel
            };

          }

        }

      }


      /*
       * API error — return a clear Arabic
       * message that explains the cause and
       * the exact fix, instead of a bare 403.
       */

      const providerBusinessError =
        hasProviderBusinessError(
          provider,
          data
        );

      if (
        !response.ok ||
        providerBusinessError
      ) {

        const upstreamStatus =
          response.ok
            ? 502
            : response.status;

        const providerMessage =
          getProviderErrorMessage(data);


        const friendlyMessage =
          provider === "minimax"
            ? explainMiniMaxError(
                upstreamStatus,
                usedModel,
                providerMessage,
                data?.base_resp?.status_code
              )
            : explainGroqError(
                upstreamStatus,
                usedModel,
                hasImage,
                providerMessage
              );


        const minimaxBillingIssue =
          provider === "minimax" &&
          isMiniMaxBillingFailure(
            upstreamStatus,
            data?.base_resp?.status_code,
            providerMessage
          );


        console.error(
          `${provider === "minimax" ? "MiniMax" : "Groq"} API Error`,
          {
            status:
              upstreamStatus,

            upstreamCode:
              data?.base_resp?.status_code,

            model:
              usedModel,

            billing:
              minimaxBillingIssue,

            message:
              providerMessage
          }
        );


        if (
          minimaxBillingIssue
        ) {

          console.error(
            "MINIMAX_BALANCE_EXHAUSTED: recharge the MiniMax account or switch the site to a Groq model. " +
            "Set MINIMAX_GROQ_FALLBACK=false to disable automatic Groq fallback."
          );

        }


        return sendJSON(
          res,
          upstreamStatus,
          {

            ok:
              false,

            code:
              minimaxBillingIssue
                ? "MINIMAX_INSUFFICIENT_BALANCE"
                : provider === "minimax"
                  ? "MINIMAX_API_ERROR"
                  : "GROQ_API_ERROR",

            error:
              friendlyMessage,

            detail:
              providerMessage ||
              undefined,

            upstreamStatus:
              response.status,

            upstreamCode:
              data?.base_resp?.status_code,

            provider,

            model:
              usedModel,

            ...(deviceMode && upstreamStatus === 429
              ? {
                  retryAfterSeconds:
                    Number(response.headers.get("retry-after")) || undefined
                }
              : {}),

            ...(minimaxBillingIssue &&
              isMiniMaxFallbackEnabled()
              ? {

                  notice:
                    {

                      type:
                        "billing",

                      provider:
                        "minimax",

                      text:
                        "رصيد MiniMax غير كافٍ (1008). " +
                        (
                          groqKeys.length
                            ? "جرّب إعادة الإرسال؛ سيتم تحويل الطلب تلقائيًا إلى Groq في حال توفر مفتاحه. "
                            : "أضف GROQ_API_KEY أو GROQ_API_KEY2 في Vercel ليعمل التحويل التلقائي إلى Groq. "
                        ) +
                        "أو اشحن رصيد MiniMax وأعد المحاولة."

                    }

                }
              : {})

          }
        );

      }


      /*
       * Extract response
       */

      const rawReply =
        data
          ?.choices
          ?.[0]
          ?.message
          ?.content;


      const reply =
        cleanReply(
          rawReply
        );


      /*
       * Empty response
       */

      if (
        !reply
      ) {

        return sendJSON(
          res,
          502,
          {

            ok:
              false,

            code:
              provider === "minimax"
                ? "EMPTY_MINIMAX_REPLY"
                : "EMPTY_GROQ_REPLY",

            error:
              provider === "minimax"
                ? "لم يرجع MiniMax إجابة نصية."
                : "لم يرجع Groq إجابة نصية.",

            provider,

            model:
              usedModel,

            ...(billingFallback
              ? {

                  notice:
                    {

                      type:
                        "billing",

                      provider:
                        "minimax",

                      model:
                        billingFallback.model,

                      text:
                        "رصيد MiniMax غير كافٍ (1008)، لذلك تم تحويل هذا الطلب تلقائيًا إلى Groq (" +
                        billingFallback.model +
                        ") ليبقى الموقع يعمل. اشحن رصيد MiniMax لإعادة تفعيل Aso Max."

                    }

                }
              : {})

          }
        );

      }


      /*
       * Success
       */

      return sendJSON(
        res,
        200,
        {

          ok:
            true,

          reply,

          provider,

          model:
            usedModel,

          usage:
            normalizeUsage(
              data?.usage
            ),

          ...(webResult && webResult.ok
            ? {
                web: {
                  ok: true,
                  source: webResult.source,
                  count: webResult.results.length,
                  results: webResult.results
                }
              }
            : webResult
              ? {
                  web: {
                    ok: false,
                    count: 0,
                    results: []
                  }
                }
              : {}),

          ...(billingFallback
            ? {

                notice:
                  {

                    type:
                      "billing",

                    provider:
                      "minimax",

                    model:
                      billingFallback.model,

                    text:
                      "رصيد MiniMax غير كافٍ (1008)، لذلك تم تحويل هذا الطلب تلقائيًا إلى Groq (" +
                      billingFallback.model +
                      ") ليبقى الموقع يعمل. اشحن رصيد MiniMax لإعادة تفعيل Aso Max."

                  }

              }
            : {})

        }
      );


    } catch (
      error
    ) {

      console.error(
        "ASO (آسو الأذرع الأخطبوطية) /api/chat error",
        error
      );


      return sendJSON(
        res,
        500,
        {

          ok:
            false,

          code:
            "SERVER_ERROR",

          error:
            error?.message ||
            "حدث خطأ غير متوقع في الخادم."

        }
      );

    }

  };


/*
 * اختبارات داخلية
 */
module.exports._test = {
  resetRateLimit() {
    resetRateLimits();
  },
  getProPlanCodes,
  isValidProCode,
  applySkillsToMessages,
  extractLatestUserText,
  injectWebContext,
  sanitizeLocation,
  getProviderTimeoutMs,
  SYSTEM_PROMPT
};
