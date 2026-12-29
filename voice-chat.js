"use strict";

/* ==========================================================
   ASO (آسو الأذرع الأخطبوطية) — voice conversation in the chat
   - زر «تحدث مع آسو» في صندوق الكتابة.
   - نداء «يلا يا آسو» أو «أوكي آسو»: مغلق حتى يشغّله المستخدم بنفسه.

   The first half (createVoice and the text helpers) knows nothing about the
   page, so the tests drive it with a scripted microphone. mount() connects it
   to the chat.
   ========================================================== */

(function (root) {
  /* The wake phrase lives in aso-wake.js so the site and the phone bubble match
     exactly the same Arabic and English spellings. */
  const Wake = (typeof module === "object" && module.exports && typeof require === "function")
    ? require("./aso-wake.js")
    : root.AsoWake;
  if (!Wake) {
    if (root.console) root.console.warn("Aso voice: aso-wake.js is missing, so the microphone stays off.");
    return;
  }

  const LANG = Wake.ARABIC;
  const ENGLISH = Wake.ENGLISH;
  const { normalizeWord, findWake, isGoodbye } = Wake;
  const CONFIRM_MS = 320;      // a half-heard word can look like the name: «أوكي أسوّي لك…»
  const SETTLE_MS = 900;       // a breath in the middle of a request is not its end
  const STALE_MS = 2600;       // some browsers never mark a result as final
  const SILENCE_MS = 9000;     // nothing said: the conversation closes
  const READING_MS = 25000;    // the reply was only written, so leave time to read it
  const RESTART_MS = 300;
  const RETRY_MAX_MS = 30000;

  /* ---------- What was said ---------- */

  /** The reply as it should be read aloud: no code, links, markup or emoji. */
  function speechText(text, limit = 900) {
    const clean = String(text || "")
      .replace(/```[\s\S]*?(?:```|$)/g, " مقطع برمجي. ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " رابط ")
      .replace(/^[ \t:|-]{3,}$/gm, "")
      .replace(/^[ \t]*[-*•]\s+/gm, "")
      .replace(/[*#_~`>]/g, "")
      .replace(/\|/g, "، ")
      .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
      .replace(/([^\s.!?؟:؛،,])[ \t]*\n+/g, "$1. ")
      .replace(/\s+/g, " ")
      .trim();
    if (clean.length <= limit) return clean;
    const cut = clean.slice(0, limit);
    const stop = Math.max(...[...".!?؟"].map((mark) => cut.lastIndexOf(mark)));
    return stop > limit / 2 ? cut.slice(0, stop + 1) : cut.slice(0, cut.lastIndexOf(" "));
  }

  /** Short pieces: Chrome goes silent in the middle of a long utterance. */
  function speechPieces(text, size = 170) {
    const pieces = [];
    let rest = text;
    while (rest.length > size) {
      const cut = rest.slice(0, size);
      const sentence = Math.max(...[...".!?؟"].map((mark) => cut.lastIndexOf(mark)));
      const comma = Math.max(...[..."،,؛:"].map((mark) => cut.lastIndexOf(mark)));
      const end = sentence > 30 ? sentence + 1 : comma > 60 ? comma + 1 : cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : size;
      pieces.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    if (rest) pieces.push(rest);
    return pieces;
  }

  /* ---------- The conversation ----------
     off → wake (waiting for the phrase) → listening → thinking → speaking → listening … */

  function createVoice({
    Recognition,
    speaker,
    ask,
    cancelAsk = () => {},
    allowed = () => true,
    speaks = () => true,
    continuous = true,
    clock = root,
    language = LANG,
    onChange = () => {},
    onWake = () => {},
    onLanguage = () => {},
    onProblem = () => {}
  }) {
    let phase = "off";
    let wake = false;
    let ear = null;       // the open recognition session
    let ready = false;    // the browser confirmed that the microphone is on
    let text = "";
    let note = "";
    // Arabic by default; it follows the script of what is actually said, so an
    // English "Okay Aso …" keeps being listened to in English afterwards.
    let lang = language === ENGLISH ? ENGLISH : LANG;
    let turn = 0;         // raised whenever an answer that is still on its way is no longer wanted
    let failures = 0;
    const timers = {};

    const wait = (name, ms, run) => {
      clock.clearTimeout(timers[name]);
      timers[name] = clock.setTimeout(() => { timers[name] = 0; run(); }, ms);
    };
    const drop = (...names) => names.forEach((name) => { clock.clearTimeout(timers[name]); timers[name] = 0; });
    const view = () => ({ phase, wake, ready, text, note, lang, trouble: phase === "wake" && failures > 1 });
    const emit = () => onChange(view());

    function closeEar() {
      drop("confirm", "settle", "restart");
      ready = false;
      const old = ear;
      ear = null;
      if (old) { try { old.rec.abort(); } catch (_) { /* Already closed. */ } }
    }

    function openEar() {
      closeEar();
      const rec = new Recognition();
      const mine = { rec, from: 0, picks: [], woke: false, heard: false, error: "", at: clock.Date.now() };
      ear = mine;
      rec.lang = lang;
      rec.continuous = continuous;
      rec.interimResults = true;
      rec.maxAlternatives = 4;
      const live = (run) => (event) => { if (ear === mine) run(event); };
      rec.onstart = live(() => {
        ready = true;
        if (phase === "listening" && !text && !timers.silence) wait("silence", SILENCE_MS, finish);
        emit();
      });
      rec.onresult = live((event) => {
        mine.heard = true;
        failures = 0;
        const results = Array.from(event.results);
        if (phase === "wake") hearWake(mine, results);
        else if (phase === "listening") hearRequest(mine, results);
      });
      rec.onerror = live((event) => { mine.error = event.error || "unknown"; });
      rec.onend = live(() => ended(mine));
      try {
        rec.start();
      } catch (_) {
        mine.error = "start";
        ended(mine);
      }
    }

    function ended(mine) {
      const pending = Boolean(timers.confirm);
      drop("confirm", "settle", "stale");
      if (pending) wakeUp(mine);
      ear = null;
      ready = false;

      // A device without an Arabic speech model still hears "Okay Aso" and
      // "Yalla ya Aso" in English, so the conversation switches instead of dying.
      if (mine.error === "language-not-supported" && lang !== ENGLISH) {
        lang = ENGLISH;
        onLanguage(lang);
        if (phase === "listening" && text) { submit(); return; }
        if (phase === "listening" || phase === "wake") {
          if (allowed()) wait("restart", RESTART_MS, openEar);
          emit();
          return;
        }
      }
      if (["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"].includes(mine.error)) {
        problem(mine.error);
        return;
      }
      if (phase === "listening") {
        if (text) { submit(); return; }
        if (mine.error === "network") { problem("network"); return; }
        wait("restart", RESTART_MS, openEar);
        emit();
        return;
      }
      if (phase === "wake") {
        const early = !mine.heard && clock.Date.now() - mine.at < 1500;
        failures = early || mine.error === "network" ? failures + 1 : 0;
        if (allowed()) wait("restart", Math.min(RETRY_MAX_MS, RESTART_MS * 2 ** failures), openEar);
        emit();
      }
    }

    function problem(code) {
      if (code !== "network") wake = false;
      onProblem(code);
      finish();
    }

    /* Results are read from `from` on. A finished result keeps the alternative
       that contains the wake phrase, when the first one missed it. */
    function transcript(mine, results, finalOnly) {
      let line = "";
      for (let i = mine.from; i < results.length; i += 1) {
        const result = results[i];
        if (result.isFinal && mine.picks[i] === undefined) {
          const options = Array.from(result, (option) => option.transcript);
          const wanted = (phase === "wake" || mine.woke) && !findWake(`${line} ${options[0]}`);
          mine.picks[i] = (wanted && options.find((option) => findWake(`${line} ${option}`))) || options[0];
        }
        if (finalOnly && !result.isFinal) break;
        line += ` ${result.isFinal ? mine.picks[i] : result[0].transcript}`;
      }
      return line.replace(/\s+/g, " ").trim();
    }

    function hearWake(mine, results) {
      if (speaker.busy()) {         // ASO reading a message aloud must not call itself
        drop("confirm");
        mine.from = results.length;
        return;
      }
      const line = transcript(mine, results);
      const found = findWake(line);
      if (!found) {
        drop("confirm");
        // The last finished result stays: «يلا» and «يا آسو» can arrive separately.
        if (results[results.length - 1].isFinal) mine.from = results.length - 1;
        return;
      }
      const heardIn = Wake.learnedLanguage(line, lang);
      if (heardIn !== lang) {
        lang = heardIn;
        onLanguage(lang);
      }
      if (found.rest || findWake(transcript(mine, results, true))) {
        wakeUp(mine);
        hearRequest(mine, results);
      } else if (!timers.confirm) {
        wait("confirm", CONFIRM_MS, () => wakeUp(mine));
      }
    }

    function wakeUp(mine) {
      drop("confirm");
      mine.woke = true;
      turn += 1;
      phase = "listening";
      text = "";
      note = "";
      wait("silence", SILENCE_MS, finish);
      onWake();
      emit();
    }

    function hearRequest(mine, results) {
      const line = transcript(mine, results);
      const settled = results[results.length - 1].isFinal;
      const found = findWake(line);
      if (mine.woke && !found) {
        if (settled) finish();   // it only sounded like the phrase at first
        return;
      }
      text = found ? found.rest : line;
      note = "";
      drop("settle", "stale");
      if (text) {
        drop("silence");
        if (settled) wait("settle", SETTLE_MS, submit);
        else wait("stale", STALE_MS, submit);
      } else if (!timers.silence) {
        wait("silence", SILENCE_MS, finish);
      }
      emit();
    }

    function listen(silence = SILENCE_MS) {
      phase = "listening";
      text = "";
      drop("silence", "settle", "stale");
      if (silence !== SILENCE_MS) wait("silence", silence, finish);
      openEar();
      emit();
    }

    async function submit() {
      const words = text.trim();
      drop("silence", "settle", "stale");
      closeEar();
      if (!words || isGoodbye(words)) { finish(); return; }

      phase = "thinking";
      note = "";
      turn += 1;
      const mine = turn;
      emit();
      let reply = null;
      try { reply = await ask(words, () => mine === turn); } catch (_) { /* The chat shows the reason. */ }
      if (mine !== turn) return;

      let spoken = false;
      if (reply && speaks()) {
        phase = "speaking";
        emit();
        spoken = await speaker.say(reply);
        if (mine !== turn) return;
        if (!spoken) note = "no-voice";
      }
      if (!reply) note = "no-reply";
      if (!allowed()) { finish(); return; }
      listen(reply && !spoken ? READING_MS : SILENCE_MS);
    }

    /** The button: works with or without the wake phrase. */
    function talk() {
      if (!Recognition) { onProblem("unsupported"); return; }
      turn += 1;
      note = "";
      speaker.stop();
      listen();
    }

    /** Ends the conversation; ASO goes back to waiting for the phrase if that is on. */
    function finish() {
      const quiet = phase === "speaking";
      turn += 1;
      drop("silence", "settle", "stale");
      closeEar();
      if (quiet) speaker.stop();
      text = "";
      note = "";
      failures = 0;
      phase = wake ? "wake" : "off";
      if (wake && allowed()) openEar();
      emit();
    }

    /** The one button beside the text: send now, stop the answer, or cut in. */
    function act() {
      if (phase === "listening") {
        if (text) submit(); else finish();
      } else if (phase === "thinking" || phase === "speaking") {
        turn += 1;
        note = "";
        if (phase === "thinking") cancelAsk(); else speaker.stop();
        listen();
      }
    }

    function setWake(on) {
      if (on && !Recognition) { onProblem("unsupported"); return; }
      wake = Boolean(on);
      if (phase === "off" || phase === "wake") finish(); else emit();
    }

    /** Call when `allowed()` may have changed: page hidden, another microphone in use. */
    function refresh() {
      if (!allowed()) {
        if (phase === "listening") finish();
        else if (phase === "wake") { closeEar(); emit(); }
      } else if (phase === "wake" && !ear && !timers.restart) {
        failures = 0;
        openEar();
        emit();
      }
    }

    /** Used by the page when the stored language is cleared. */
    function setLanguage(next) {
      const value = next === ENGLISH ? ENGLISH : LANG;
      if (value === lang) return;
      lang = value;
      if (phase === "wake") openEar();
      emit();
    }

    return { talk, finish, act, setWake, refresh, view, setLanguage };
  }

  const helpers = { findWake, isGoodbye, speechText, speechPieces, createVoice, LANG, ENGLISH };
  if (typeof module === "object" && module.exports) {
    module.exports = helpers;
    return;
  }

  /* ---------- The page ---------- */

  const byId = (id) => document.getElementById(id);
  const STORE = { wake: "tmd_wake_phrase", speak: "tmd_voice_replies", lang: "tmd_voice_lang" };
  const load = (key) => { try { return window.localStorage.getItem(key); } catch (_) { return null; } };
  const save = (key, value) => { try { window.localStorage.setItem(key, value); } catch (_) { /* Private mode. */ } };

  const PROBLEMS = {
    unsupported: "متصفحك لا يدعم المحادثة الصوتية. جرّب Chrome أو Edge أو Safari.",
    "not-allowed": "الميكروفون غير مسموح لهذا الموقع. اسمح به من أيقونة القفل بجانب العنوان ثم أعد المحاولة.",
    "service-not-allowed": "المتصفح أوقف خدمة التعرف على الكلام في هذه الصفحة. افتح الموقع في نافذة مستقلة.",
    "audio-capture": "لم أجد ميكروفونًا. وصّل واحدًا ثم أعد المحاولة.",
    "language-not-supported": "التعرف على الكلام في هذا المتصفح لا يدعم العربية ولا الإنجليزية.",
    network: "تعذر الوصول إلى خدمة التعرف على الكلام في متصفحك. تحقق من الاتصال، أو جرّب Chrome أو Edge."
  };

  function createSpeaker() {
    const synth = window.speechSynthesis;
    let stopNow = null;

    async function voices() {
      const ready = synth.getVoices();
      if (ready.length) return ready;
      await new Promise((done) => {
        synth.addEventListener?.("voiceschanged", done, { once: true });
        window.setTimeout(done, 1200);
      });
      return synth.getVoices();
    }

    function speakPiece(piece, lang, voice) {
      return new Promise((done) => {
        const utterance = new SpeechSynthesisUtterance(piece);
        // Chrome drops the end event of an utterance nobody holds on to.
        speakPiece.current = utterance;
        utterance.lang = voice ? voice.lang : lang;
        if (voice) utterance.voice = voice;
        utterance.rate = 1.03;
        const guard = window.setTimeout(() => done(true), 5000 + piece.length * 160);
        const end = (ok) => { window.clearTimeout(guard); done(ok); };
        utterance.onend = () => end(true);
        utterance.onerror = () => end(false);
        synth.speak(utterance);
      });
    }

    return {
      busy: () => Boolean(synth && synth.speaking),
      stop() {
        if (stopNow) stopNow();
        if (synth) synth.cancel();
      },
      /** False when the reply could not be read aloud. */
      async say(reply) {
        const line = speechText(reply);
        if (!synth || !line) return false;
        let stopped = false;
        stopNow = () => { stopped = true; };
        const arabic = (line.match(/[\u0600-\u06FF]/g) || []).length;
        const latin = (line.match(/[A-Za-z]/g) || []).length;
        const lang = arabic * 2 >= latin ? LANG : ENGLISH;
        const all = await voices();
        const known = all.filter((voice) => voice.lang.toLowerCase().startsWith(lang.slice(0, 2)));
        // With no voice for the language the browser would read nonsense or nothing.
        if (all.length && !known.length) return false;
        const voice = known.find((option) => /natural|online/i.test(option.name))
          || known.find((option) => option.lang.replace("_", "-") === lang) || known[0];
        synth.cancel();
        for (const piece of speechPieces(line)) {
          if (stopped) break;
          if (!(await speakPiece(piece, lang, voice))) return stopped;
        }
        return true;
      }
    };
  }

  function createChime() {
    let audio = null;
    return {
      // Browsers only allow sound after a click, so this is prepared on one.
      prepare() {
        try {
          audio = audio || new (window.AudioContext || window.webkitAudioContext)();
          if (audio.state === "suspended") audio.resume();
        } catch (_) { audio = null; }
      },
      play() {
        if (!audio || audio.state !== "running") return;
        [[659, 0], [988, 0.09]].forEach(([frequency, delay]) => {
          const at = audio.currentTime + delay;
          const tone = audio.createOscillator();
          const gain = audio.createGain();
          tone.frequency.value = frequency;
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(0.09, at + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
          tone.connect(gain).connect(audio.destination);
          tone.start(at);
          tone.stop(at + 0.24);
        });
      }
    };
  }

  /** Sends the words as an ordinary chat message and returns ASO's reply. */
  function createAsk() {
    let sending = false;
    return {
      cancel() { if (sending) window.TMDAI?.stopRequest(); },
      async ask(words, wanted) {
        const app = window.TMDAI;
        const input = byId("input");
        while (app.state.busy) {
          await new Promise((done) => window.setTimeout(done, 150));
          if (!wanted()) return null;
        }
        // What the user was typing is kept and put back.
        const draft = input.value;
        const mission = input.dataset.tmdDailyMission;
        delete input.dataset.tmdDailyMission;
        input.value = words;
        const before = new Set(app.state.messages);
        sending = true;
        try {
          const done = app.sendMessage();
          if (draft) {
            input.value = draft;
            if (mission) input.dataset.tmdDailyMission = mission;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
          await done;
        } finally {
          sending = false;
        }
        const last = app.state.messages[app.state.messages.length - 1];
        return last && last.role === "assistant" && !before.has(last) && typeof last.content === "string"
          ? last.content
          : null;
      }
    };
  }

  function mount() {
    const composer = document.querySelector(".composer-inner");
    const page = byId("appContainer");
    const talkButton = byId("talkButton");
    const panel = byId("voicePanel");
    const consent = byId("voiceConsent");
    const hint = byId("wakeQuickHint");
    const wakeToggle = byId("wakePhraseToggle");
    const speakToggle = byId("voiceReplyToggle");
    if (!composer || !page || !talkButton || !panel) return;

    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const android = /Android/i.test(navigator.userAgent);
    const speaker = createSpeaker();
    const chime = createChime();
    const chat = createAsk();
    const say = (message, type) => window.TMDAI?.showToast(message, type);
    let otherMicrophone = false;

    const voice = createVoice({
      Recognition,
      speaker,
      ask: chat.ask,
      cancelAsk: chat.cancel,
      // The microphone is only ever open while this chat is in front of the user.
      allowed: () => document.visibilityState === "visible" && !page.hidden && !otherMicrophone,
      speaks: () => load(STORE.speak) !== "0",
      // Android repeats finished words when a session is continuous.
      continuous: !android,
      language: load(STORE.lang) === ENGLISH ? ENGLISH : LANG,
      onChange: render,
      // The chat follows the language the user actually speaks: Arabic, English,
      // or a mix — so "Okay Aso, summarize this" is heard in English next time.
      onLanguage: (lang) => save(STORE.lang, lang),
      onWake() {
        chime.play();
        const settings = byId("modalBackdrop");
        if (settings && !settings.classList.contains("hidden")) byId("modalClose")?.click();
        window.dispatchEvent(new CustomEvent("aso:wake"));
      },
      onProblem(code) {
        if (code === "not-allowed" || code === "service-not-allowed") save(STORE.wake, "0");
        say(PROBLEMS[code] || PROBLEMS.network, "error");
      }
    });

    const STATE = {
      listening: (view) => view.text
        ? ["أسمعك…", view.text]
        : !view.ready
          ? ["أجهّز الميكروفون…", "إن سألك المتصفح فاسمح بالميكروفون."]
          : ["أسمعك، تفضّل", {
            "no-voice": "لم أستطع قراءة الرد بصوت، فهو مكتوب في المحادثة.",
            "no-reply": "لم يصل رد. قلها مرة أخرى.",
            "": "قل ما تريد، وسأرسله عندما تسكت."
          }[view.note]],
      thinking: () => ["آسو يفكّر…", "سيظهر الرد في المحادثة."],
      speaking: () => ["آسو يتكلّم", "سأسمعك بعد أن أنتهي."]
    };
    const ACTION = {
      send: ["أرسل", '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>'],
      stop: ["أوقف", '<rect x="6" y="6" width="12" height="12" rx="2"/>'],
      cut: ["قاطعه", '<path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>']
    };

    const stateLine = byId("voiceState");
    const textLine = byId("voiceText");
    const actionButton = byId("voiceAction");
    const closeButton = byId("voiceClose");
    let actionShown = "";
    let hearing = 0;
    let lastText = "";

    function render(view) {
      const open = view.phase !== "off" && view.phase !== "wake";
      const hadFocus = composer.contains(document.activeElement);
      const opening = open && panel.hidden;
      const closing = !open && !panel.hidden;
      panel.hidden = !open;
      composer.classList.toggle("is-voice", open);

      if (open) {
        closeConsent();
        const [title, line] = STATE[view.phase](view);
        panel.dataset.phase = view.phase;
        if (stateLine.textContent !== title) stateLine.textContent = title;
        textLine.textContent = line.length > 150 ? `…${line.slice(-150)}` : line;
        textLine.classList.toggle("is-words", Boolean(view.text) && view.phase === "listening");

        const action = view.phase === "speaking" ? "cut" : view.phase === "thinking" ? "stop" : view.text ? "send" : "";
        actionButton.hidden = !action;
        if (action && action !== actionShown) {
          const [label, icon] = ACTION[action];
          actionButton.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${label}</span>`;
          actionButton.title = action === "cut" ? "أوقف القراءة وتكلّم" : label;
        }
        actionShown = action;

        if (view.text && view.text !== lastText) {
          panel.classList.add("is-hearing");
          window.clearTimeout(hearing);
          hearing = window.setTimeout(() => panel.classList.remove("is-hearing"), 700);
        }
        lastText = view.text;
      }
      // One microphone at a time: the phone bubble stops listening for the wake
      // phrase while this conversation owns the microphone.
      if (opening) window.dispatchEvent(new CustomEvent("aso:microphone", { detail: { active: true, owner: "chat" } }));
      if (closing) window.dispatchEvent(new CustomEvent("aso:microphone", { detail: { active: false, owner: "chat" } }));
      if (opening && hadFocus) closeButton.focus({ preventScroll: true });
      if (closing && hadFocus) talkButton.focus({ preventScroll: true });

      const on = view.wake;
      document.documentElement.dataset.asoWake = on ? "on" : "off";
      document.documentElement.dataset.asoVoiceLang = view.lang === ENGLISH ? "en" : "ar";
      if (wakeToggle) wakeToggle.checked = on;

      // The button says what it is doing, in both languages.
      const busy = view.phase === "thinking" || view.phase === "speaking";
      talkButton.dataset.state = open ? view.phase : on ? "wake" : "idle";
      talkButton.setAttribute("aria-pressed", open ? "true" : "false");
      talkButton.setAttribute("aria-label", open
        ? view.phase === "listening" ? "آسو يسمعك الآن — اضغط للإرسال أو الإنهاء"
          : busy ? "آسو يعمل — اضغط للمقاطعة"
            : "محادثة صوتية مع آسو"
        : "تحدث مع آسو — Talk to Aso");
      if (hint) {
        const live = view.phase === "wake" && view.ready;
        hint.dataset.state = !on ? "off" : view.trouble ? "trouble" : live || open ? "on" : "paused";
        hint.setAttribute("aria-checked", on ? "true" : "false");
        hint.querySelector("[data-wake-label]").textContent = !on
          ? "نداء «يلا يا آسو» · Yalla ya Aso"
          : view.trouble ? "تعذر الاستماع، أعيد المحاولة"
            : view.lang === ENGLISH ? "Listening for “Okay Aso”" : "أسمع «يلا يا آسو»";
        hint.title = on
          ? "الميكروفون مفتوح وينتظر «يلا يا آسو» أو «أوكي آسو» — أو Okay Aso / Yalla ya Aso. اضغط للإيقاف."
          : "اضغط ليبدأ آسو عندما تناديه: «يلا يا آسو»، «أوكي آسو»، Okay Aso أو Yalla ya Aso.";
      }
    }

    function closeConsent() {
      if (consent) consent.hidden = true;
    }

    function switchWake(on) {
      if (!on) {
        save(STORE.wake, "0");
        voice.setWake(false);
        say("أوقفت الاستماع إلى النداء. الميكروفون مغلق.", "success");
        return;
      }
      if (!Recognition) {
        voice.setWake(true);
        render(voice.view());
        return;
      }
      // An open microphone needs an informed yes, so the first time explains it.
      if (load(STORE.wake) === null && consent) {
        if (wakeToggle) wakeToggle.checked = false;
        const settings = byId("modalBackdrop");
        if (settings && !settings.classList.contains("hidden")) byId("modalClose")?.click();
        voice.finish();
        consent.hidden = false;
        byId("voiceConsentYes")?.focus({ preventScroll: true });
        return;
      }
      save(STORE.wake, "1");
      chime.prepare();
      voice.setWake(true);
    }

    talkButton.addEventListener("click", () => {
      chime.prepare();
      voice.talk();
    });
    actionButton.addEventListener("click", () => voice.act());
    closeButton.addEventListener("click", () => voice.finish());
    hint?.addEventListener("click", () => switchWake(!voice.view().wake));
    hint?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      hint.click();
    });
    wakeToggle?.addEventListener("change", () => switchWake(wakeToggle.checked));
    if (speakToggle) {
      speakToggle.checked = load(STORE.speak) !== "0";
      speakToggle.addEventListener("change", () => {
        save(STORE.speak, speakToggle.checked ? "1" : "0");
        if (!speakToggle.checked) speaker.stop();
      });
    }
    if (android) byId("voiceConsentAndroid")?.removeAttribute("hidden");
    byId("voiceConsentYes")?.addEventListener("click", () => {
      closeConsent();
      save(STORE.wake, "1");
      chime.prepare();
      voice.setWake(true);
      hint?.focus({ preventScroll: true });
    });
    byId("voiceConsentNo")?.addEventListener("click", () => {
      closeConsent();
      hint?.focus({ preventScroll: true });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || document.querySelector(".modal-backdrop:not(.hidden)")) return;
      if (!panel.hidden) voice.finish();
      else if (consent && !consent.hidden) closeConsent();
    });
    document.addEventListener("visibilitychange", voice.refresh);
    window.addEventListener("aso:microphone", (event) => {
      const detail = (event && event.detail) || {};
      // Its own announcements are not another microphone.
      if (detail.owner === "chat") return;
      otherMicrophone = Boolean(detail.active);
      voice.refresh();
    });
    new MutationObserver(voice.refresh).observe(page, { attributes: true, attributeFilter: ["hidden"] });

    render(voice.view());

    // Turned on earlier: continue only where the browser will not ask again.
    if (Recognition && load(STORE.wake) === "1") {
      Promise.resolve()
        .then(() => navigator.permissions.query({ name: "microphone" }))
        .then((permission) => { if (permission.state === "granted") voice.setWake(true); })
        .catch(() => { /* Stays off until the user presses the button. */ });
    }

    window.AsoVoice = {
      talk: voice.talk,
      stop: voice.finish,
      setWake: switchWake,
      view: voice.view,
      language: () => voice.view().lang,
      setLanguage: voice.setLanguage
    };
  }

  mount();
})(typeof window === "undefined" ? globalThis : window);
