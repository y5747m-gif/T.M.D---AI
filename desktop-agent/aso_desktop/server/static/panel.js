"use strict";
/* The control panel. It shows what the agent reports and sends the user's words and decisions back. */

const WORDS = {
  ar: {
    title: "آسو لسطح المكتب", mode: "طريقة العمل", fast: "سريع", verified: "موثّق", emergency: "إيقاف طارئ", task: "المهمة", live: "الشاشة مباشرة",
    this_panel: "هذه اللوحة", takeover: "خذ التحكم", stop: "أوقف المهمة", pause: "إيقاف مؤقت", resume: "استئناف", settings: "الإعدادات", tasks: "المهام السابقة",
    close: "إغلاق", language: "لغة اللوحة", s_speak: "اقرأ الردود بصوت", s_free: "محادثة صوتية مستمرة", s_free_note: "يستمع آسو طوال الوقت، فتقول «توقف» أو «نعم» دون أن تلمس شيئًا.",
    s_pause: "توقّف عندما أحرّك الماوس", s_pause_note: "يترك لك التحكم فورًا ويكمل حين تطلب.", s_dom: "متصفح خاص بآسو",
    s_dom_note: "نافذة Chrome أو Edge منفصلة يقرأ صفحاتها بدقة، بلا حساباتك.", s_steps: "أقصى عدد خطوات للمهمة", s_server: "خادم ASO AI", quit: "أغلق البرنامج",
    forget: "احذف السجل", forget_sure: "سيُحذف سجل كل المهام من هذا الجهاز. هل تتابع؟", speak_now: "تحدّث", send: "أرسل",
    ready: "جاهز", working: "يعمل الآن", paused: "متوقف مؤقتًا", yours: "التحكم لديك", waiting: "ينتظر ردّك", lost: "انقطع الاتصال بالبرنامج",
    placeholder: "ماذا تريد أن ينجز آسو؟", placeholder_busy: "أضف تعليمات أو صحّح المسار", placeholder_answer: "اكتب ردّك",
    welcome: "ماذا أنجز لك على هذا الجهاز؟", welcome_note: "اطلب بالعربية أو الإنجليزية. أرى الشاشة وأستخدم الماوس ولوحة المفاتيح، وأستأذنك قبل أي إرسال أو شراء أو حذف.",
    examples: ["افتح المفكرة واكتب قائمة مشتريات للأسبوع", "ابحث عن أحدث أدوات الذكاء الاصطناعي وقارن بين ثلاثة مواقع ثم اكتب تقريرًا", "Open the calculator and work out 18% of 2,450"],
    unfinished: "مهمة لم تكتمل", carry_on: "أكملها", listening: "أستمع إليك…", no_voice: "التعرّف الصوتي يحتاج Chrome أو Edge.", mic_denied: "لم يُسمح باستخدام الميكروفون. فعّل الإذن من إعدادات المتصفح.",
    mic_failed: "لم ألتقط الصوت. حاول من جديد.", voice_lang: "لغة الاستماع: العربية. اضغط للتبديل إلى الإنجليزية", approve: "نفّذ", deny: "لا تنفّذ", expires: "تنتهي المهلة بعد",
    question: "سؤال من آسو", hotkey: "الإيقاف الطارئ من أي مكان:", covered: "اللوحة تغطي الشاشة. صغّرها لترى سطح المكتب هنا.", no_picture: "تعذّر التقاط الشاشة:",
    typing: "يكتب:", keys: "يضغط:", no_tasks: "لا توجد مهام بعد.", steps: "خطوة", closed: "أُغلق البرنامج. يمكنك إغلاق هذه النافذة.", not_sent: "لم يصل طلبك إلى البرنامج. تأكد أنه يعمل ثم أعد الإرسال.",
    s_done: "اكتملت", s_failed: "لم تكتمل", s_stopped: "أُوقفت", s_interrupted: "انقطعت", s_running: "قيد التنفيذ", s_waiting: "تنتظر ردّك", s_paused: "متوقفة مؤقتًا",
    phase: { perception: "ينظر إلى الشاشة", reasoning: "يفكّر في الخطوة التالية", planning: "يخطّط", safety: "يفحص أمان الخطوة", action: "ينفّذ", observation: "ينتظر استقرار الشاشة", verification: "يتحقق من النتيجة", recovery: "يصحّح ويعيد المحاولة" },
  },
  en: {
    title: "ASO Desktop", mode: "How to work", fast: "Fast", verified: "Verified", emergency: "Emergency stop", task: "Task", live: "Live screen",
    this_panel: "This panel", takeover: "Take control", stop: "Stop task", pause: "Pause", resume: "Resume", settings: "Settings", tasks: "Past tasks",
    close: "Close", language: "Panel language", s_speak: "Read replies aloud", s_free: "Hands-free conversation", s_free_note: "ASO keeps listening, so you can say \"stop\" or \"yes\" without touching anything.",
    s_pause: "Pause when I move the mouse", s_pause_note: "You get control at once. It continues when you ask.", s_dom: "Separate browser for ASO",
    s_dom_note: "A Chrome or Edge window of its own that it reads exactly, without your accounts.", s_steps: "Most steps per task", s_server: "ASO AI server", quit: "Quit the program",
    forget: "Delete history", forget_sure: "This deletes the record of every task on this computer. Continue?", speak_now: "Speak", send: "Send",
    ready: "Ready", working: "Working", paused: "Paused", yours: "You have control", waiting: "Waiting for you", lost: "Lost the connection to the program",
    placeholder: "What should ASO do?", placeholder_busy: "Add or correct instructions", placeholder_answer: "Write your answer",
    welcome: "What should I do on this computer?", welcome_note: "Ask in Arabic or English. I see the screen, use the mouse and keyboard, and ask you before I send, buy or delete anything.",
    examples: ["Open Notepad and write a shopping list for the week", "Search for the latest AI tools, compare three websites and write a report", "افتح الحاسبة واحسب 18% من 2450"],
    unfinished: "An unfinished task", carry_on: "Finish it", listening: "Listening…", no_voice: "Voice input needs Chrome or Edge.", mic_denied: "The microphone is not allowed. Turn it on in the browser's site settings.",
    mic_failed: "I did not catch that. Try again.", voice_lang: "Listening in English. Press for Arabic", approve: "Do it", deny: "Don't do it", expires: "Expires in",
    question: "A question from ASO", hotkey: "Emergency stop from anywhere:", covered: "The panel covers the screen. Make it smaller to see the desktop here.", no_picture: "The screen could not be captured:",
    typing: "Typing:", keys: "Pressing:", no_tasks: "No tasks yet.", steps: "steps", closed: "The program is closed. You can close this window.", not_sent: "Your request did not reach the program. Check that it is running, then send it again.",
    s_done: "Done", s_failed: "Not finished", s_stopped: "Stopped", s_interrupted: "Interrupted", s_running: "Running", s_waiting: "Waiting for you", s_paused: "Paused",
    phase: { perception: "Looking at the screen", reasoning: "Choosing the next step", planning: "Planning", safety: "Checking that the step is safe", action: "Acting", observation: "Waiting for the screen to settle", verification: "Checking the result", recovery: "Correcting and trying again" },
  },
};

const $ = (id) => document.getElementById(id);
const ui = Object.fromEntries(["state", "thread", "request", "composer", "text", "mic", "voice-lang", "hint", "send", "screen", "frame", "own", "target", "pointer", "typed", "blank",
  "phase", "where", "controls", "pause", "takeover", "stop", "emergency", "settings", "tasks", "task-list", "about", "hands-free", "mode"].map((id) => [id, $(id)]));
let state = null, language = "ar", lastEvent = 0, connected = false, quitting = false;
const t = (key) => WORDS[language][key];

/* ---- Small helpers ---- */
function make(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) { node.textContent = text; node.dir = "auto"; }
  return node;
}
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}
async function post(path, data = {}) {
  const reply = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Aso-Panel": "1" }, body: JSON.stringify(data) });
  return reply.json();
}
const act = (name) => post("/api/control", { do: name }).catch(() => setLost());
const place = (node, x, y, w, h) => {
  const { x: left, y: top, w: width, h: height } = state.screen;
  node.style.left = `${((x - left) / width) * 100}%`;
  node.style.top = `${((y - top) / height) * 100}%`;
  if (w !== undefined) { node.style.width = `${(w / width) * 100}%`; node.style.height = `${(h / height) * 100}%`; }
};

/* ---- The conversation: words, plan, steps with their proof, and results ---- */
let planNode = null, stepNode = null;
function add(node) {
  const { thread } = ui;
  const atEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 90;
  thread.querySelector(".welcome")?.remove();
  thread.append(node);
  if (atEnd) thread.scrollTop = thread.scrollHeight;
}
/* The evidence is written in the panel's language, even when it starts with a word from the screen. */
function inPanelDirection(node) { node.dir = document.documentElement.dir; return node; }
function stepRow(kind, text, detail) {
  const row = make("div", `step ${kind}`);
  row.append(kind === "started" ? make("span", "dot") : icon(kind), make("span", "", text));
  if (detail) row.append(inPanelDirection(make("small", "", detail)));
  return row;
}
const show = {
  chat(event, live) {
    if (event.role === "user") {
      planNode = stepNode = null;
      add(make("p", "said", event.text));
      return;
    }
    const answer = make("div", "answer");
    answer.append(make("p", "", event.text));
    if (event.proof) {
      const proof = make("small");
      proof.append(icon("verified"), inPanelDirection(make("span", "", event.proof)));
      answer.append(proof);
    }
    stepNode?.remove();
    stepNode = null;
    add(answer);
    if (live) speak(event.text);
  },
  plan(event) {
    if (!planNode) { planNode = make("ol", "plan"); add(planNode); }
    planNode.replaceChildren(...event.steps.map((text, index) => {
      const item = make("li", index + 1 === event.at ? "at" : index + 1 < event.at ? "past" : "");
      item.append(make("span", "", text));
      return item;
    }));
  },
  step(event) {
    if (event.state === "started") {
      stepNode?.remove();
      stepNode = stepRow("started", event.text);
      add(stepNode);
      ui.target.hidden = !event.target;
      if (event.target) place(ui.target, ...event.target);
      return;
    }
    const row = stepRow(event.state, event.text, event.evidence);
    if (stepNode) stepNode.replaceWith(row); else add(row);
    stepNode = null;
    ui.target.hidden = true;
    ui.thread.scrollTop = ui.thread.scrollHeight;
  },
  activity(event) { if (event.level === "warn") add(stepRow("warn", event.text)); },
  phase(event) { ui.phase.textContent = t("phase")[event.name] || ""; },
  screen(event) { ui.where.textContent = event.window || event.app; },
  task(event) {
    const running = ["running", "paused", "waiting"].includes(event.status);
    Object.assign(state, { busy: running, paused: event.status === "paused", takeover: Boolean(event.takeover), interrupted: null });
    if (event.status === "done") planNode?.querySelectorAll("li").forEach((item) => { item.className = "past"; });
    if (!running) { ui.target.hidden = ui.pointer.hidden = ui.typed.hidden = true; }
    paint();
  },
  request(event, live) {
    if (!live) return;
    state.request = event.request;
    paintRequest();
    speak(event.request.question && event.request.kind === "question" ? event.request.question : `${event.request.title}. ${event.request.question}`);
  },
  request_closed(event) {
    if (state.request?.id === event.id) { state.request = null; paintRequest(); }
  },
  mouse(event) {
    ui.pointer.hidden = false;
    place(ui.pointer, event.x, event.y);
  },
  input(event, live) {
    if (!live) return;
    if (event.what === "type" || event.what === "keys") {
      inPanelDirection(ui.typed).textContent = event.what === "type" ? `${t("typing")} ${event.text}` : `${t("keys")} ${event.keys}`;
      ui.typed.hidden = false;
      clearTimeout(show.timer);
      show.timer = setTimeout(() => { ui.typed.hidden = true; }, 2600);
    } else {
      ui.pointer.classList.remove("pressed");
      void ui.pointer.getBoundingClientRect(); // restart the animation
      ui.pointer.classList.add("pressed");
    }
  },
};

function welcome() {
  const box = make("div", "welcome");
  if (state.interrupted) {
    const old = state.interrupted, card = make("div", "unfinished");
    const button = make("button", "primary", t("carry_on"));
    button.onclick = () => post("/api/resume_task", { id: old.id }).catch(setLost);
    card.append(make("b", "", t("unfinished")), make("p", "", old.task), button);
    ui.thread.append(card);
  }
  box.append(make("h3", "", t("welcome")), make("p", "", t("welcome_note")));
  const list = make("ul");
  for (const example of t("examples")) {
    const item = make("li"), button = make("button", "", example);
    button.onclick = () => { ui.text.value = example; grow(); ui.text.focus(); };
    item.append(button);
    list.append(item);
  }
  box.append(list);
  ui.thread.append(box);
}

/* ---- Approval card ---- */
let ticking = 0;
function paintRequest() {
  const { request } = state;
  clearInterval(ticking);
  ui.request.hidden = !request;
  paint();
  if (!request) return;
  const answer = (value) => post("/api/answer", { id: request.id, answer: value }).catch(setLost);
  const parts = [make("h3", "", request.kind === "approval" ? request.title : t("question")), make("p", "what", request.kind === "approval" ? request.step : request.question)];
  if (request.kind === "approval") {
    const facts = make("dl");
    for (const fact of request.facts) facts.append(make("dt", "", fact.label), make("dd", "", fact.value));
    const yes = make("button", "primary", t("approve")), no = make("button", "plain", t("deny")), left = make("time");
    yes.onclick = () => answer(true);
    no.onclick = () => answer(false);
    const tick = () => {
      const seconds = Math.max(0, Math.round(request.until - Date.now() / 1000));
      left.textContent = `${t("expires")} ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    };
    tick();
    ticking = setInterval(tick, 1000);
    const footer = make("footer");
    footer.append(yes, no, left);
    if (request.question) parts.push(make("p", "what", request.question));
    parts.push(facts, footer);
  }
  ui.request.replaceChildren(...parts);
  if (request.kind === "question") ui.text.focus();
}

/* ---- State of the whole panel ---- */
function paint() {
  const status = !connected ? "lost" : state.request ? "waiting" : state.takeover ? "yours" : state.paused ? "paused" : state.busy ? "working" : "ready";
  ui.state.textContent = quitting ? t("closed") : t(status);
  ui.state.className = `state ${status === "lost" && !quitting ? "lost" : status === "ready" ? "" : "busy"}`;
  ui.controls.hidden = !state.busy;
  ui.screen.classList.toggle("live", state.busy && !state.paused);
  const paused = state.paused;
  ui.pause.className = paused ? "resume" : "";
  ui.pause.querySelector("span").textContent = t(paused ? "resume" : "pause");
  ui.pause.querySelector("use").setAttribute("href", paused ? "#i-play" : "#i-pause");
  ui.takeover.hidden = paused;
  if (!state.busy) { ui.phase.textContent = ""; ui.where.textContent = state.hotkey ? `${t("hotkey")} ${state.hotkey.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())}` : ""; }
  else if (state.request) ui.phase.textContent = t("waiting");
  else if (paused) ui.phase.textContent = t(state.takeover ? "yours" : "paused");
  ui.text.placeholder = t(state.request?.kind === "question" ? "placeholder_answer" : state.busy ? "placeholder_busy" : "placeholder");
}
function translate() {
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = t(node.dataset.t);
  for (const node of document.querySelectorAll("[data-label]")) { node.title = t(node.dataset.label); node.setAttribute("aria-label", t(node.dataset.label)); }
  ui.frame.alt = t("live");
  paintVoice();
}
function paintSettings() {
  const { settings } = state;
  for (const field of ui.settings.querySelectorAll("[name]")) {
    if (field.type === "checkbox") field.checked = settings[field.name]; else field.value = settings[field.name];
  }
  ui.mode.querySelector(`[value="${settings.mode}"]`).checked = true;
  ui.about.textContent = `ASO AI Desktop ${state.version} · ${state.screen.w}×${state.screen.h}${state.usage.model ? ` · ${state.usage.model}` : ""}`;
}
function setLost() { connected = false; if (state) paint(); }

function hello(event) {
  const first = !state || state.settings.language !== event.state.settings.language || lastEvent === 0 || event.history.length && event.history.at(-1).n < lastEvent;
  state = event.state;
  connected = true;
  language = state.settings.language;
  document.querySelector(".stage").style.setProperty("--ratio", state.screen.w / state.screen.h);
  if (first) {
    ui.thread.replaceChildren();
    planNode = stepNode = null;
    voice.language = localStorage.getItem("aso-voice") || language;
    translate();
    if (!event.history.some((old) => old.kind === "chat")) welcome();
  }
  const { busy, paused, takeover, request, interrupted } = state;
  for (const old of event.history) receive(old, false);
  Object.assign(state, { busy, paused, takeover, request, interrupted });
  paintSettings();
  paintRequest();
  ui.thread.scrollTop = ui.thread.scrollHeight * (event.history.some((old) => old.kind === "chat") ? 1 : 0);
}
function receive(event, live = true) {
  if (event.n) lastEvent = Math.max(lastEvent, event.n);
  if (event.kind === "hello") return hello(event);
  show[event.kind]?.(event, live);
}
function connect() {
  const source = new EventSource(`/api/events?after=${lastEvent}`);
  source.onmessage = (message) => receive(JSON.parse(message.data));
  source.onerror = () => { // reconnect ourselves, from the last event we saw
    source.close();
    setLost();
    if (!quitting) setTimeout(connect, 1500);
  };
}

/* ---- The live picture ---- */
async function watch() {
  let wait = 2500;
  if (!document.hidden && connected) {
    try {
      const reply = await fetch("/api/frame.jpg");
      if (!reply.ok) throw new Error((await reply.json()).error);
      const own = JSON.parse(reply.headers.get("X-Aso-Own") || "null");
      const old = ui.frame.src;
      ui.frame.src = URL.createObjectURL(await reply.blob());
      if (old) URL.revokeObjectURL(old);
      const covers = own ? (own[2] * own[3]) / (state.screen.w * state.screen.h) : 0;
      ui.own.hidden = !own;
      if (own) place(ui.own, own[0] + state.screen.x, own[1] + state.screen.y, own[2], own[3]);
      ui.blank.textContent = t("covered");
      ui.blank.hidden = covers < 0.8;
    } catch (error) {
      ui.blank.textContent = `${t("no_picture")} ${error.message}`;
      ui.blank.hidden = false;
    }
    wait = state.busy ? 260 : 1500;
  }
  setTimeout(watch, wait);
}

/* ---- Voice: the same speech services the ASO AI website uses ---- */
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const voice = { on: false, speaking: false, language: "ar", engine: null, free: localStorage.getItem("aso-hands-free") === "1" };
let hintTimer = 0;
function hint(text, seconds = 6) {
  ui.hint.textContent = text;
  ui.hint.hidden = !text;
  clearTimeout(hintTimer);
  if (text && seconds) hintTimer = setTimeout(() => hint(""), seconds * 1000);
}
function paintVoice() {
  ui.mic.setAttribute("aria-pressed", String(voice.on));
  ui["voice-lang"].textContent = voice.language === "ar" ? "ع" : "EN";
  ui["voice-lang"].title = WORDS[voice.language].voice_lang;
  ui["voice-lang"].setAttribute("aria-label", WORDS[voice.language].voice_lang);
}
function listen() {
  if (!Recognition) return hint(t("no_voice"));
  if (voice.on || voice.speaking) return;
  const engine = new Recognition();
  voice.engine = engine;
  engine.lang = voice.language === "ar" ? "ar-SA" : "en-US";
  engine.interimResults = true;
  engine.continuous = voice.free;
  let heard = "";
  engine.onstart = () => { voice.on = true; paintVoice(); hint(t("listening"), 0); };
  engine.onresult = (event) => {
    let words = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      if (result.isFinal) heard += result[0].transcript; else words += result[0].transcript;
    }
    ui.text.value = (heard || words).trim();
    grow();
    if (heard.trim()) { heard = ""; send(); }
  };
  engine.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") { setFree(false); hint(t("mic_denied"), 12); }
    else if (event.error !== "no-speech" && event.error !== "aborted") hint(t("mic_failed"));
  };
  engine.onend = () => {
    voice.on = false;
    paintVoice();
    if (ui.hint.textContent === t("listening")) hint("");
    if (voice.free && !voice.speaking) setTimeout(listen, 350);
  };
  try { engine.start(); } catch { voice.on = false; }
}
function quiet() { voice.engine?.abort(); }
function setFree(on) {
  voice.free = on;
  localStorage.setItem("aso-hands-free", on ? "1" : "0");
  ui["hands-free"].checked = on;
  quiet();
  if (on) setTimeout(listen, 350);
}
function speak(text) {
  if (!state.settings.speak || !window.speechSynthesis) return;
  const clean = String(text).replace(/```[\s\S]*?```/g, " ").replace(/[*#_~`>|]/g, "").replace(/https?:\/\/\S+/g, language === "ar" ? " رابط " : " link ").trim().slice(0, 900);
  if (!clean) return;
  window.speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(clean);
  words.lang = /[\u0600-\u06ff]/.test(clean) ? "ar-SA" : "en-US";
  words.rate = 1.03;
  const match = window.speechSynthesis.getVoices().find((option) => option.lang.toLowerCase().startsWith(words.lang.slice(0, 2)));
  if (match) words.voice = match;
  // The microphone is off while ASO speaks, so it never answers its own question with a "yes" it read aloud.
  words.onstart = () => { voice.speaking = true; quiet(); };
  words.onend = words.onerror = () => { voice.speaking = false; if (voice.free) listen(); };
  window.speechSynthesis.speak(words);
}
function hush() { voice.speaking = false; window.speechSynthesis?.cancel(); }

/* ---- Sending ---- */
function grow() {
  ui.text.style.height = "auto";
  ui.text.style.height = `${ui.text.scrollHeight}px`;
  ui.send.disabled = !ui.text.value.trim();
}
async function send() {
  const text = ui.text.value.trim();
  if (!text) return;
  hush();
  ui.text.value = "";
  grow();
  try { await post("/api/command", { text }); } catch { ui.text.value = text; grow(); setLost(); hint(t("not_sent"), 10); }
}
ui.composer.onsubmit = (event) => { event.preventDefault(); send(); };
ui.text.oninput = grow;
ui.text.onkeydown = (event) => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); } };
ui.mic.onclick = () => { hush(); if (voice.on) { if (voice.free) setFree(false); else voice.engine.stop(); } else listen(); };
ui["voice-lang"].onclick = () => { voice.language = voice.language === "ar" ? "en" : "ar"; localStorage.setItem("aso-voice", voice.language); paintVoice(); if (voice.on) quiet(); };
ui["hands-free"].onchange = (event) => setFree(event.target.checked);

/* ---- Controls ---- */
ui.pause.onclick = () => act(state.paused ? "resume" : "pause");
ui.takeover.onclick = () => act("takeover");
ui.stop.onclick = () => act("stop");
ui.emergency.onclick = () => { hush(); act("emergency"); };
$("open-settings").onclick = () => { paintSettings(); ui.settings.showModal(); };
ui.settings.addEventListener("change", async (event) => {
  const field = event.target;
  if (!field.name) return;
  const value = field.type === "checkbox" ? field.checked : field.type === "number" ? Number(field.value) : field.value;
  const { settings } = await post("/api/settings", { [field.name]: value });
  state.settings = settings;
  if (settings.language !== language) {
    language = settings.language;
    translate();
    paint();
    paintRequest();
    if (ui.thread.querySelector(".welcome")) { ui.thread.replaceChildren(); welcome(); }
  }
  paintSettings(); // shows what was really accepted
});
ui.mode.onchange = async (event) => { state.settings = (await post("/api/settings", { mode: event.target.value })).settings; };
$("quit").onclick = async () => { quitting = true; await post("/api/quit"); ui.settings.close(); setLost(); setTimeout(() => window.close(), 700); };
$("open-tasks").onclick = async () => {
  const { tasks } = await (await fetch("/api/tasks")).json();
  ui["task-list"].replaceChildren(...tasks.map((task) => {
    const item = make("li"), when = new Date(task.updated * 1000).toLocaleString(language === "ar" ? "ar-EG" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
    item.append(make("span", "", task.task), make("small", "", `${t(`s_${task.status}`)} · ${task.steps} ${t("steps")} · ${when}`));
    if (["interrupted", "stopped", "failed"].includes(task.status) && !state.busy) {
      const button = make("button", "plain", t("carry_on"));
      button.onclick = async () => { ui.tasks.close(); await post("/api/resume_task", { id: task.id }); };
      item.append(button);
    }
    return item;
  }));
  if (!tasks.length) ui["task-list"].append(make("li", "", t("no_tasks")));
  $("forget").hidden = !tasks.length || state.busy;
  ui.tasks.showModal();
};
$("forget").onclick = async () => { if (confirm(t("forget_sure"))) { await post("/api/forget"); ui.tasks.close(); } };

ui["hands-free"].checked = voice.free;
grow();
connect();
watch();
if (voice.free) setTimeout(listen, 1200);
