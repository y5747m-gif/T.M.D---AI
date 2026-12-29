"use strict";

/*
 * ============================================================
 * ASO (آسو الأذرع الأخطبوطية)
 * Groq Vision API
 *
 * ASO (آسو الأذرع الأخطبوطية) -> /api/image -> Groq Vision
 *
 * لا يوجد OpenAI API Key
 * ============================================================
 */

const GROQ_URL =
  "https://api.groq.com/openai/v1/chat/completions";


const configuredVisionModel = String(process.env.GROQ_VISION_MODEL || "").trim();
const VISION_MODEL =
  /^qwen\/qwen3\.8-27b$/.test(configuredVisionModel)
    ? configuredVisionModel
    : "qwen/qwen3.8-27b";
const MAX_IMAGE_DATA_URL_CHARS = 2700000;
const MAX_PROMPT_CHARS = 2400;
const IMAGE_DATA_URL_PATTERN = /^data:image\/(?:png|jpe?g|webp|gif);base64,([a-z0-9+/=\s]+)$/i;


const { applyCors } = require("./_cors");
const { enforceRateLimit, resetRateLimits } = require("./_ratelimit");
const {
  getRotatedGroqApiKeys,
  canRetryGroqWithAnotherKey
} = require("./_groq-keys");
const {
  getGroupBaseUrl,
  getGroupVisionModel,
  getRotatedGroupApiKeys,
  isGroupVisionConfigured,
  canRetryGroupWithAnotherKey
} = require("./_group");

async function requestGroqVision(apiKey, messages) {
  return fetch(
    GROQ_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: VISION_MODEL,
        messages,
        temperature: 0.3,
        max_completion_tokens:
          Number(process.env.IMAGE_MAX_COMPLETION_TOKENS) || 8192,
        reasoning_effort: "none"
      })
    }
  );
}

async function requestGroupVision(apiKey, messages) {
  return fetch(
    `${getGroupBaseUrl()}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: getGroupVisionModel(),
        messages,
        temperature: 0.3,
        max_tokens:
          Number(process.env.IMAGE_MAX_COMPLETION_TOKENS) || 8192
      })
    }
  );
}

module.exports = async function handler(req, res) {

  /*
   * ==========================================================
   * CORS — same-origin + ALLOWED_ORIGINS فقط (لا نجمة)
   * ==========================================================
   */

  res.setHeader(
    "Cache-Control",
    "no-store"
  );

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
   * ==========================================================
   * POST ONLY
   * ==========================================================
   */

  if (req.method !== "POST") {

    return res
      .status(405)
      .json({

        ok: false,

        error:
          "Method Not Allowed"

      });

  }


  /*
   * ==========================================================
   * RATE LIMIT — حماية ذاكرية لكل IP
   * ==========================================================
   */

  const rateLimitPerHour =
    Number(process.env.IMAGE_MAX_REQUESTS_PER_HOUR) || 10000;

  const rate = enforceRateLimit(
    req,
    {
      name: "image",
      limit: rateLimitPerHour,
      windowMs: 60 * 60 * 1000
    }
  );

  if (!rate.ok) {

    res.setHeader(
      "Retry-After",
      String(rate.retryAfterSeconds)
    );

    return res
      .status(429)
      .json({

        ok: false,

        error:
          "تم تجاوز الحد المسموح من طلبات تحليل الصور. حاول بعد " +
          rate.retryAfterSeconds +
          " ثانية."

      });

  }


  /*
   * ==========================================================
   * GROQ KEY
   * ==========================================================
   */

  const apiKeys = getRotatedGroqApiKeys();


  if (!apiKeys.length && !isGroupVisionConfigured()) {

    console.error(
      "GROQ_API_KEY / GROQ_API_KEY2 are missing."
    );


    return res
      .status(500)
      .json({

        ok: false,

        error:
          "GROQ_API_KEY أو GROQ_API_KEY2 غير موجود في Vercel. أضف مفتاح Groq أو فعّل بوابة Group API (GROUP_API_KEY + GROUP_API_BASE_URL + GROUP_API_IMAGE_MODEL)."

      });

  }


  try {

    /*
     * ========================================================
     * BODY
     * ========================================================
     */

    const body =
      typeof req.body === "string"

        ? JSON.parse(
            req.body || "{}"
          )

        : (
            req.body || {}
          );


    const image =
      body.image ||
      body.imageUrl ||
      body.dataUrl;


    const prompt =
      typeof body.prompt === "string" &&
      body.prompt.trim()

        ? body.prompt.trim().slice(0, MAX_PROMPT_CHARS)

        : "حلل الصورة الحالية فقط من المشهد العام إلى التفاصيل الدقيقة. استخرج النصوص والأرقام القابلة للقراءة، صف العناصر والمواضع والألوان، واذكر ما هو غير واضح بدل التخمين.";


    /*
     * ========================================================
     * VALIDATE IMAGE
     * ========================================================
     */

    if (
      typeof image !== "string" ||
      !image.trim()
    ) {

      return res
        .status(400)
        .json({

          ok: false,

          error:
            "لم يتم إرسال صورة."

        });

    }


    /*
     * ========================================================
     * VALIDATE DATA URL
     * ========================================================
     */

    const imageMatch = image.match(IMAGE_DATA_URL_PATTERN);
    if (!imageMatch) {
      return res
        .status(400)
        .json({
          ok: false,
          error: "صيغة الصورة غير صحيحة. استخدم PNG أو JPG أو WEBP أو GIF بصيغة Data URL."
        });
    }

    if (image.length > MAX_IMAGE_DATA_URL_CHARS) {
      return res
        .status(413)
        .json({
          ok: false,
          error: "حجم الصورة كبير جدًا. حاول إرسال صورة أصغر."
        });
    }

    const base64 = imageMatch[1].replace(/\s+/g, "");
    if (!base64 || base64.length % 4 === 1 || !/^[a-z0-9+/]*={0,2}$/i.test(base64)) {
      return res
        .status(400)
        .json({
          ok: false,
          error: "بيانات الصورة غير مكتملة أو غير صالحة."
        });
    }

    const approximateBytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
    if (approximateBytes > 2 * 1024 * 1024) {
      return res
        .status(413)
        .json({
          ok: false,
          error: "حجم الصورة كبير جدًا. حاول إرسال صورة أصغر."
        });
    }


    /*
     * ========================================================
     * GROQ VISION MESSAGE
     * ========================================================
     */

    const messages = [

      {

        role:
          "system",

        content:
          `
أنت ASO Vision (آسو الأذرع الأخطبوطية)، مساعد متخصص في تحليل الصور.

تعليماتك:

- حلل الصورة الحالية المرسلة فقط؛ لا تعتمد على صورة سابقة ولا تخلط بين المرفقات.
- افحصها من المشهد العام إلى التفاصيل الدقيقة، وركّز على مركز الصورة وحوافها والتفاصيل الصغيرة والنصوص والأرقام والعلاقات المكانية.
- اذكر النصوص الظاهرة إذا كان من الممكن قراءتها، ولا تخمّن النص غير الواضح.
- صف العناصر المهمة بوضوح، وميّز ما تراه فعلًا عن أي استنتاج.
- إذا طلب المستخدم استخراج معلومات من الصورة، حاول استخراجها بدقة ونظّمها في نقاط.
- إذا كانت الصورة غير واضحة أو جزء منها خارج التركيز، أخبر المستخدم بذلك وحدد الجزء المتأثر.
- أجب بالعربية إذا كان المستخدم يتحدث بالعربية.
          `.trim()

      },

      {

        role:
          "user",

        content: [

          {

            type:
              "text",

            text:
              prompt

          },

          {

            type:
              "image_url",

            image_url: {

              url:
                image

            }

          }

        ]

      }

    ];


    /*
     * ========================================================
     * REQUEST GROQ
     * ========================================================
     */

    let response = null;
    let data = {};

    /*
     * بوابة Group API (إن كانت مفعّلة) تُجرَّب أولًا لتحليل الصورة؛
     * عند فشلها يعود التحليل تلقائيًا إلى Groq Vision كما هو حاليًا.
     */
    let usedGroup = false;

    if (isGroupVisionConfigured()) {

      const groupKeys = getRotatedGroupApiKeys();

      for (let k = 0; k < groupKeys.length; k++) {

        try {

          response = await requestGroupVision(groupKeys[k], messages);
          data = await response.json().catch(() => ({}));

        } catch (networkError) {

          if (k < groupKeys.length - 1) {

            console.warn(
              `Group API Vision key #${k + 1} unreachable (${networkError?.name || "network"}). Trying the next configured Group API key.`
            );

            continue;

          }

          console.warn(
            `Group API Vision unreachable (${networkError?.name || "network"}). Falling back to Groq Vision.`
          );

          response = null;
          data = {};

          break;

        }

        if (response.ok) {

          usedGroup = true;
          break;

        }

        if (
          k < groupKeys.length - 1 &&
          canRetryGroupWithAnotherKey(response, data)
        ) {

          console.warn(
            `Group API Vision key #${k + 1} failed (HTTP ${response.status}). Trying the next configured Group API key.`
          );

          continue;

        }

        break;

      }

      if (!usedGroup) {

        response = null;
        data = {};

      }

    }


    /*
     * جرّب مفاتيح Groq بالترتيب: عند نفاد حصة مفتاح أو فشله
     * ينتقل تحليل الصورة تلقائيًا إلى GROQ_API_KEY2 أو المفتاح التالي.
     */
    for (let k = 0; !usedGroup && k < apiKeys.length; k++) {
      try {
        response = await requestGroqVision(apiKeys[k], messages);
        data = await response.json().catch(() => ({}));
      } catch (networkError) {
        if (k < apiKeys.length - 1) {
          console.warn(
            `Groq Vision key #${k + 1} unreachable (${networkError?.name || "network"}). Trying the next configured Groq key.`
          );
          continue;
        }
        throw networkError;
      }

      if (response.ok) break;

      if (
        k < apiKeys.length - 1 &&
        canRetryGroqWithAnotherKey(response, data)
      ) {
        console.warn(
          `Groq Vision key #${k + 1} failed (HTTP ${response.status}). Trying the next configured Groq key.`
        );
        continue;
      }

      break;
    }


    /*
     * ========================================================
     * GROQ ERROR
     * ========================================================
     */

    if (!response.ok) {

      console.error(
        "Groq Vision Error:",
        data
      );


      return res
        .status(
          response.status
        )
        .json({

          ok: false,

          error:
            data?.error?.message ||

            "حدث خطأ أثناء تحليل الصورة بواسطة Groq.",

          model:
            VISION_MODEL

        });

    }


    /*
     * ========================================================
     * REPLY
     * ========================================================
     */

    const reply =
      data
        ?.choices
        ?.[0]
        ?.message
        ?.content;


    /*
     * ========================================================
     * EMPTY RESPONSE
     * ========================================================
     */

    if (
      typeof reply !== "string" ||
      !reply.trim()
    ) {

      console.error(
        "Groq Vision returned no text:",
        data
      );


      return res
        .status(502)
        .json({

          ok: false,

          error:
            "لم يرجع Groq نتيجة لتحليل الصورة."

        });

    }


    /*
     * ========================================================
     * SUCCESS
     * ========================================================
     */

    return res
      .status(200)
      .json({

        ok: true,

        reply:
          reply.trim(),

        model:
          data?.model ||
          VISION_MODEL

      });


  } catch (error) {

    /*
     * ========================================================
     * UNEXPECTED ERROR
     * ========================================================
     */

    console.error(
      "ASO Vision (آسو الأذرع الأخطبوطية) Error:",
      error
    );


    return res
      .status(500)
      .json({

        ok: false,

        error:
          error?.message ||

          "حدث خطأ غير متوقع أثناء تحليل الصورة."

      });

  }

};

module.exports._test = {
  resetRateLimit() {
    resetRateLimits();
  }
};
