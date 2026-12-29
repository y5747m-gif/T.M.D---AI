const crypto = require("crypto");
const { put } = require("@vercel/blob");
const { isOwner } = require("./_auth");
const { applyCors } = require("./_cors");
const { enforceRateLimit, resetRateLimits } = require("./_ratelimit");

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_DATA_URL_CHARS = Math.ceil((MAX_IMAGE_SIZE * 4) / 3) + 128;

const ALLOWED_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif"
};


/* ========================================
   JSON RESPONSE
======================================== */

function json(res, status, data) {
  return res.status(status).json(data);
}


/* ========================================
   DATA URL PARSER
======================================== */

function parseImageDataUrl(dataUrl) {
  const raw = String(dataUrl || "").trim();
  if (!raw || raw.length > MAX_DATA_URL_CHARS) return null;

  const match = raw.match(
    /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i
  );
  if (!match) return null;

  const contentType = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, "");
  if (!ALLOWED_TYPES[contentType] || !base64 || base64.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    return null;
  }

  let buffer;
  try {
    buffer = Buffer.from(base64, "base64");
  } catch {
    return null;
  }
  if (!buffer?.length || buffer.length > MAX_IMAGE_SIZE) return null;

  // The declared MIME type is not trusted on its own. Reject content that
  // does not carry the signature of the claimed raster format.
  const signatures = {
    "image/jpeg": buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
    "image/png": buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/gif": buffer.subarray(0, 4).toString("ascii") === "GIF8",
    "image/webp": buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP"
  };
  if (!signatures[contentType]) return null;

  return {
    contentType,
    extension: ALLOWED_TYPES[contentType],
    buffer
  };
}


/* ========================================
   MAIN HANDLER
======================================== */

module.exports = async function handler(req, res) {

  res.setHeader(
    "Cache-Control",
    "no-store"
  );

  if (applyCors(req, res, {
    methods: "POST, OPTIONS",
    headers: "Content-Type, Authorization"
  })) return;

  /* ----------------------------------------
     METHOD
  ---------------------------------------- */

  if (req.method !== "POST") {
    return json(res, 405, {
      ok: false,
      error: "استخدم POST."
    });
  }


  const rate = enforceRateLimit(req, {
    name: "owner-upload",
    limit: 10000,
    windowMs: 60 * 60 * 1000
  });
  if (!rate.ok) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    return json(res, 429, {
      ok: false,
      error: "تم تجاوز حد رفع الصور. حاول لاحقًا."
    });
  }

  /* ----------------------------------------
     OWNER CHECK
  ---------------------------------------- */

  if (!isOwner(req)) {
    return json(res, 401, {
      ok: false,
      error: "غير مصرح."
    });
  }


  /* ----------------------------------------
     VERCEL BLOB
  ---------------------------------------- */

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return json(res, 500, {
      ok: false,
      error:
        "BLOB_READ_WRITE_TOKEN غير موجود. أنشئ Vercel Blob واربطه بالمشروع."
    });
  }


  try {

    const body =
      typeof req.body === "string"
        ? JSON.parse(req.body || "{}")
        : req.body || {};


    const dataUrl =
      String(body.dataUrl || "");

    const type =
      String(body.type || "").toLowerCase();
    if (type !== "logo" && type !== "background") {
      return json(res, 400, {
        ok: false,
        error: "نوع الرفع غير مدعوم. استخدم logo أو background."
      });
    }


    /* ----------------------------------------
       IMAGE VALIDATION
    ---------------------------------------- */

    if (!dataUrl.startsWith("data:image/")) {
      return json(res, 400, {
        ok: false,
        error: "الملف المرسل ليس صورة."
      });
    }


    const image =
      parseImageDataUrl(dataUrl);


    if (!image) {
      return json(res, 400, {
        ok: false,
        error:
          "صيغة الصورة غير مدعومة. استخدم JPG أو PNG أو WEBP أو GIF."
      });
    }


    /* ----------------------------------------
       SIZE CHECK
    ---------------------------------------- */

    if (image.buffer.length > MAX_IMAGE_SIZE) {
      return json(res, 413, {
        ok: false,
        error:
          "حجم الصورة يجب ألا يتجاوز 5MB."
      });
    }


    /* ----------------------------------------
       UPLOAD FOLDER
    ---------------------------------------- */

    /*
     * This endpoint remains an OWNER/admin
     * upload endpoint.
     *
     * User image analysis does NOT use this
     * endpoint.
     */

    const folder = type === "logo" ? "branding" : "backgrounds";


    /* ----------------------------------------
       SAFE FILE NAME
    ---------------------------------------- */

    const filename =
      `${folder}/${Date.now()}-${crypto.randomBytes(12).toString("hex")}.${image.extension}`;


    /* ----------------------------------------
       VERCEL BLOB UPLOAD
    ---------------------------------------- */

    const blob = await put(
      filename,
      image.buffer,
      {
        access: "public",

        contentType:
          image.contentType,

        addRandomSuffix: false,

        cacheControlMaxAge:
          31536000
      }
    );


    /* ----------------------------------------
       SUCCESS
    ---------------------------------------- */

    return json(res, 200, {
      ok: true,

      url: blob.url,

      pathname:
        blob.pathname,

      contentType:
        image.contentType,

      size:
        image.buffer.length
    });


  } catch (error) {

    console.error(
      "TMD AI Upload error:",
      error
    );


    return json(res, 500, {
      ok: false,
      error:
        "تعذر رفع الصورة."
    });
  }
};

module.exports._test = {
  parseImageDataUrl,
  resetRateLimit() {
    resetRateLimits();
  }
};
