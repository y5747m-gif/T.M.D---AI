"use strict";


const { applyCors } = require("./_cors");


module.exports =
  async function handler(
    req,
    res
  ) {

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
          headers: "Authorization"
        }
      )
    ) {

      return;

    }


    if (
      req.method !==
      "POST"
    ) {

      return res
        .status(405)
        .json({

          ok:
            false,

          error:
            "استخدم POST."

        });

    }


    return res
      .status(200)
      .json({

        ok:
          true,

        message:
          "تم تسجيل خروج المالك."

      });

  };
