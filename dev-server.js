const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const localEnvPath = path.join(ROOT, ".env.local");
if (fs.existsSync(localEnvPath)) {
  for (const line of fs.readFileSync(localEnvPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (match && process.env[match[1]] === undefined) {
      let value = match[2].trim();
      // إزالة علامات الاقتباس المحيطة إن وُجدت
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[match[1]] = value;
    }
  }
}
const PORT = process.env.PORT || 3000;

/*
 * ترويسات حماية مطابقة لـ vercel.json.
 * استثناء مقصود: في بيئة التطوير/المعايش الحي نسمح بإطار المعاينة
 * (frame-ancestors '*' وبدون X-Frame-Options)، بينما الإنتاج على Vercel
 * يستخدم frame-ancestors 'self' + X-Frame-Options: SAMEORIGIN.
 */
const CSP_FRAME_ANCESTORS = process.env.CSP_FRAME_ANCESTORS || "*";
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(self), microphone=(self), camera=(), payment=()",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'self'; object-src 'none'; " +
    `frame-ancestors ${CSP_FRAME_ANCESTORS}; form-action 'self'; ` +
    "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' data: https://fonts.gstatic.com; " +
    "img-src 'self' data: blob: https:; " +
    "media-src 'self' data: blob: https:; " +
    "connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; frame-src 'self'"
};

function applySecurityHeaders(res) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".apk": "application/vnd.android.package-archive",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf"
};

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  let pathname = parsedUrl.pathname;

  applySecurityHeaders(res);

  // Handle API routes
  if (pathname.startsWith("/api/")) {
    const apiName = pathname.replace(/^\/api\//, "").replace(/\.js$/, "");
    const apiPath = path.join(ROOT, "api", `${apiName}.js`);

    if (fs.existsSync(apiPath)) {
      try {
        delete require.cache[require.resolve(apiPath)];
        const handler = require(apiPath);
        
        // Polyfill req.query and res helpers for serverless handler
        req.query = Object.fromEntries(parsedUrl.searchParams);
        
        let body = "";
        req.on("data", chunk => { body += chunk; });
        req.on("end", async () => {
          if (body) {
            try {
              req.body = JSON.parse(body);
            } catch {
              req.body = body;
            }
          }
          
          res.status = function(code) {
            this.statusCode = code;
            return this;
          };
          res.json = function(data) {
            this.setHeader("Content-Type", "application/json; charset=utf-8");
            this.end(JSON.stringify(data));
            return this;
          };
          res.send = function(data) {
            this.end(data);
            return this;
          };
          
          try {
            await handler(req, res);
          } catch (err) {
            console.error("API handler error:", err);
            if (!res.writableEnded) {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: err.message }));
            }
          }
        });
        return;
      } catch (err) {
        console.error("Failed to load API:", err);
        res.writeHead(500, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    }
  }

  // Handle Static Files
  if (pathname === "/") {
    pathname = "/index.html";
  }

  // مواءمة مع vercel.json: /manifest.json يخدم نفس محتوى web.webmanifest
  if (pathname === "/manifest.json") {
    pathname = "/web.webmanifest";
  }

  // منع الوصول للملفات المخفية (مثل .git و .env)
  if (pathname.split("/").some(seg => seg.startsWith("."))) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("404 Not Found");
  }

  let filePath = path.join(ROOT, pathname);

  // محاكاة cleanUrls الخاصة بـ Vercel: /about -> /about.html
  if (!fs.existsSync(filePath) && !path.extname(pathname)) {
    const htmlCandidate = path.join(ROOT, `${pathname}.html`);
    if (fs.existsSync(htmlCandidate)) {
      filePath = htmlCandidate;
    }
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const headers = {
      "Content-Type": contentType
    };
    if (ext === ".apk") {
      headers["Content-Disposition"] = `attachment; filename="${path.basename(filePath)}"`;
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  } else {
    // صفحة 404 حقيقية بحالة 404 (بدل إرجاع الصفحة الرئيسية بحالة 200)
    const notFoundPath = path.join(ROOT, "404.html");
    if (fs.existsSync(notFoundPath)) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      fs.createReadStream(notFoundPath).pipe(res);
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("404 Not Found");
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`ASO (آسو الأذرع الأخطبوطية) dev server running at http://0.0.0.0:${PORT}`);
});
