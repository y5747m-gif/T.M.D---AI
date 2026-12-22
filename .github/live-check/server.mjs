// Temporary: checks the published site and /api/chat after the merge. Removed when done.
import fs from "node:fs"; import { createHash } from "node:crypto"; import { createRequire } from "node:module";
const { _test } = createRequire(import.meta.url)("../../phone-agent.js");
const base = "https://t-m-d-ai.vercel.app", root = process.env.ROOT, lines = [];
const log = (...a) => { const l = a.join(" "); console.log(l); lines.push(l); fs.writeFileSync(`${process.env.OUT}/server.txt`, lines.join("\n") + "\n"); };
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
for (const file of ["TMD-AI.apk", "TMD-AI-Control.apk", "floating-assistant.js", "floating-assistant.css"]) {
  const r = await fetch(`${base}/${file}?check=${Date.now()}`); const body = Buffer.from(await r.arrayBuffer());
  log(r.status === 200 && sha(body) === sha(fs.readFileSync(`${root}/${file}`)) ? "PASS" : "**FAIL**", `/${file}`, r.status, body.length, "bytes", r.headers.get("content-type"), r.headers.get("content-disposition") || "", "same as main:", sha(body) === sha(fs.readFileSync(`${root}/${file}`)));
}
const privacy = await fetch(`${base}/privacy`); const html = await privacy.text(); log(/نسخة التحكم في الهاتف/.test(html) ? "PASS" : "**FAIL**", "/privacy", privacy.status, "has the phone-control section");
const ask = async (label, body) => { const t = Date.now(); const r = await fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }); const text = await r.text(); let data = {}; try { data = JSON.parse(text); } catch { /* not JSON */ } log(`${label}: HTTP ${r.status} in ${Date.now() - t}ms | model ${data.model} | usage ${JSON.stringify(data.usage)} | reply ${JSON.stringify(data.reply ?? text.slice(0, 500))}${data.code ? " | code " + data.code + " " + data.error : ""}`); return data; };
const model = "openai/gpt-oss-120b", task = "ابعت رسالة SMS للرقم 5558 قول له أنا في الطريق";
const phone = (extra) => ({ mode: "phone", model, messages: [{ role: "user", content: _test.buildPrompt({ task, ...extra }) }] });
const screen = { app: "الرسائل", package: "com.google.android.apps.messaging", elements: [{ id: 1, kind: "button", text: "بحث" }, { id: 2, kind: "button", text: "بدء محادثة" }, { text: "لا محادثات" }] };
const first = await ask("phone, first step", phone({})); log("  parsed:", JSON.stringify(_test.parseStep(first.reply)));
const second = await ask("phone, on a screen", phone({ screen, steps: ['open_app "Messages" -> ok'] })); log("  parsed:", JSON.stringify(_test.parseStep(second.reply)));
await ask("ordinary chat", { model, messages: [{ role: "user", content: "عاصمة مصر إيه؟ رد بكلمة واحدة." }] });
