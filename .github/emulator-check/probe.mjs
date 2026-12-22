import fs from "node:fs"; import { createRequire } from "node:module";
const { _test } = createRequire(import.meta.url)("../../phone-agent.js");
const base = "https://t-m-d-ai-git-arena-f05da255-t-m-d-ai-y5747m-gif.vercel.app"; const lines = [];
const ask = async (label, body) => { const t = Date.now(); const r = await fetch(base + "/api/chat", { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const text = await r.text(); lines.push(`${label}: ${r.status} ${Date.now() - t}ms ${text.slice(0, 700).replace(/\s+/g, " ")}`); };
const screen = { app: "Launcher", package: "com.launcher", elements: [{ id: 1, kind: "item", text: "Messages" }, { id: 2, kind: "item", text: "Chrome" }] };
const prompt = (extra) => _test.buildPrompt({ task: "ابعت رسالة SMS للرقم 5558 قول له أنا في الطريق", ...extra });
await ask("phone, first step", { mode: "phone", model: "openai/gpt-oss-120b", messages: [{ role: "user", content: prompt({}) }] });
if (/^phone, first step: 200/.test(lines[0])) { await ask("phone, with screen", { mode: "phone", model: "openai/gpt-oss-120b", messages: [{ role: "user", content: prompt({ screen, steps: ["home -> ok"] }) }] }); await ask("ordinary chat", { model: "openai/gpt-oss-120b", messages: [{ role: "user", content: "عاصمة مصر إيه؟" }] }); }
fs.writeFileSync(process.env.OUT + "/probe.txt", lines.join("\n") + "\n"); console.log(lines.join("\n"));
