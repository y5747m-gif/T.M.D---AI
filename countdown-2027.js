"use strict";

/* ===========================================================================
   Aso AI · 2027 prologue
   A self-contained, code-only presentation. It has no external assets and no
   audio: a 19-node timeline travels from 2009 to 2027, the seal assembles,
   fireworks celebrate the arrival, and the chat app is released.
   =========================================================================== */

(function () {
  "use strict";

  if (typeof document === "undefined") return;

  const YEAR_START = 2009;
  const YEAR_END = 2027;
  const YEAR_SPAN = YEAR_END - YEAR_START;
  const YEAR_COUNT = YEAR_SPAN + 1;
  const DURATION_MS = 14000;
  const YEAR_PHASE_END = 0.82;
  const ARRIVAL_PROGRESS = 0.82;
  const CELEBRATION_PROGRESS = 0.92;
  const EXIT_PROGRESS = 0.985;
  const TAU = Math.PI * 2;

  // The timeline is drawn in a 1200 × 700 coordinate space. Keeping the
  // geometry here (rather than measuring a hidden SVG) lets the nodes line up
  // with the stretched path on every viewport.
  const ARC = {
    p0: [110, 580],
    p1: [360, 500],
    p2: [840, 360],
    p3: [1090, 120]
  };

  const MILESTONES = [
    { year: 2009, label: "البداية", copy: "رحلة عبر السنوات، نحو بداية جديدة." },
    { year: 2013, label: "النمو", copy: "كل عام يحمل فرصة جديدة." },
    { year: 2017, label: "التوسع", copy: "نمضي خطوة أخرى إلى الأمام." },
    { year: 2021, label: "التحول", copy: "نتطلع إلى ما هو قادم." },
    { year: 2024, label: "التجربة", copy: "أفكار جديدة، وإمكانيات أكبر." },
    { year: 2027, label: "الوصول", copy: "عام جديد، وبدء جديد." }
  ];
  const MILESTONE_YEARS = new Set(MILESTONES.map((item) => item.year));

  const FIREWORK_COLORS = ["#f6e3b0", "#fff3cf", "#E8C766", "#C9A227", "#F2D98E", "#ffffff"];
  const CONFETTI_COLORS = ["#f6e3b0", "#fff3cf", "#E8C766", "#C9A227", "#F2D98E", "#ffffff"];
  const MAX_PARTICLES = 1500;
  const MAX_CONFETTI = 110;
  const GRAVITY = 0.115;
  const DRAG = 0.988;

  const el = {};
  let nodeEls = [];
  let particles = [];
  let confetti = [];
  let flashes = [];

  let running = false;
  let finished = false;
  let rafId = 0;
  let startedAt = 0;
  let lastFrame = 0;
  let currentYear = YEAR_START;
  let currentMilestone = -1;
  let phase = "journey";
  let reducedMotion = false;
  let savedFocus = null;
  let hideTimer = 0;
  let safetyTimer = 0;
  let finishCallback = null;
  let arcLength = 0;
  let canvasCtx = null;
  let canvasSize = { width: 0, height: 0, dpr: 1 };
  let lastBurstAt = -1e9;
  let nextBurstDelay = 700;
  let hiddenAt = 0;

  function byId(id) {
    return document.getElementById(id);
  }

  function cacheElements() {
    el.overlay = byId("countdownExperience");
    el.year = byId("countdownYear");
    el.step = byId("countdownStep");
    el.remaining = byId("countdownRemaining");
    el.caption = byId("countdownCaption");
    el.copy = byId("countdownCopy");
    el.arc = byId("countdownArcProgress");
    el.nodes = byId("countdownNodes");
    el.seal = byId("countdownSeal");
    el.canvas = byId("countdownFireworks");
    el.skip = byId("countdownSkip");
    el.progress = byId("countdownProgressBar");
    el.announcement = byId("countdownAnnouncement");
    el.app = byId("appContainer");
  }

  function cubicPoint(t) {
    const mt = 1 - t;
    const x =
      mt * mt * mt * ARC.p0[0] +
      3 * mt * mt * t * ARC.p1[0] +
      3 * mt * t * t * ARC.p2[0] +
      t * t * t * ARC.p3[0];
    const y =
      mt * mt * mt * ARC.p0[1] +
      3 * mt * mt * t * ARC.p1[1] +
      3 * mt * t * t * ARC.p2[1] +
      t * t * t * ARC.p3[1];
    return [x, y];
  }

  function buildNodes() {
    if (!el.nodes) return;
    el.nodes.textContent = "";
    nodeEls = [];
    for (let index = 0; index < YEAR_COUNT; index += 1) {
      const [x, y] = cubicPoint(index / YEAR_SPAN);
      const year = YEAR_START + index;
      const node = document.createElement("span");
      node.className = "countdown-node";
      node.style.left = `${(x / 1200) * 100}%`;
      node.style.top = `${(y / 700) * 100}%`;
      if (MILESTONE_YEARS.has(year)) node.classList.add("is-milestone");
      if (index === YEAR_COUNT - 1) node.classList.add("is-final");
      el.nodes.appendChild(node);
      nodeEls.push(node);
    }
  }

  function prepareArc() {
    if (!el.arc) return;
    try {
      arcLength = el.arc.getTotalLength() || 1200;
    } catch (error) {
      arcLength = 1200;
    }
    el.arc.style.strokeDasharray = String(arcLength);
    el.arc.style.strokeDashoffset = String(arcLength);
  }

  function updateNodes(year) {
    for (let index = 0; index < nodeEls.length; index += 1) {
      const nodeYear = YEAR_START + index;
      const node = nodeEls[index];
      node.classList.toggle("is-past", nodeYear < year);
      node.classList.toggle("is-current", nodeYear === year);
    }
  }

  function updateMilestone(year) {
    let index = 0;
    for (let i = 0; i < MILESTONES.length; i += 1) {
      if (year >= MILESTONES[i].year) index = i;
    }
    if (index === currentMilestone) return;
    currentMilestone = index;
    if (el.caption) el.caption.textContent = MILESTONES[index].label;
    if (el.copy) el.copy.textContent = MILESTONES[index].copy;
    if (el.announcement) {
      el.announcement.textContent = `العام ${MILESTONES[index].year} — ${MILESTONES[index].label}`;
    }
  }

  function yearForProgress(progress) {
    const t = Math.max(0, Math.min(progress / YEAR_PHASE_END, 1));
    return Math.round(YEAR_START + t * YEAR_SPAN);
  }

  function updateYear(progress) {
    const year = yearForProgress(progress);
    if (year === currentYear) return;
    currentYear = year;
    if (el.year) el.year.textContent = String(year);
    if (el.step) el.step.textContent = String(year - YEAR_START + 1);
    if (el.remaining) el.remaining.textContent = String(YEAR_END - year);
    updateNodes(year);
    updateMilestone(year);
  }

  function updateTimeline(progress) {
    if (!el.arc || !arcLength) return;
    el.arc.style.strokeDashoffset = String(arcLength * (1 - Math.max(0, Math.min(progress, 1))));
  }

  function setAppInert(inert) {
    const surfaces = [el.app || byId("appContainer"), byId("premiumLanding")].filter(Boolean);
    for (const surface of surfaces) {
      try {
        surface.inert = inert;
        if (inert) surface.setAttribute("aria-hidden", "true");
        else surface.removeAttribute("aria-hidden");
      } catch (error) {
        /* Inert is an enhancement; the overlay still blocks pointer input. */
      }
    }
  }

  function setPhase(nextPhase) {
    if (phase === nextPhase) return;
    phase = nextPhase;
    if (el.overlay) el.overlay.dataset.phase = nextPhase;
  }

  function updatePhases(progress) {
    if (progress >= ARRIVAL_PROGRESS && phase !== "arrival") {
      setPhase("arrival");
      if (el.announcement) el.announcement.textContent = "وصلنا إلى 2027";
      if (!reducedMotion) celebrateStart();
    }
    if (progress >= CELEBRATION_PROGRESS && phase !== "celebration") {
      setPhase("celebration");
    }
    if (progress >= EXIT_PROGRESS && phase !== "exit") {
      setPhase("exit");
    }
  }

  function start(options) {
    if (running) return false;
    const settings = options || {};
    cacheElements();
    if (!el.overlay || !el.year || !el.arc || !el.nodes) return false;

    window.clearTimeout(hideTimer);
    window.clearTimeout(safetyTimer);
    window.cancelAnimationFrame(rafId);

    reducedMotion = typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    savedFocus = document.activeElement;
    finished = false;
    running = true;
    phase = "journey";
    currentYear = YEAR_START;
    currentMilestone = -1;
    particles = [];
    confetti = [];
    flashes = [];
    lastBurstAt = -1e9;
    nextBurstDelay = 700;
    hiddenAt = 0;
    finishCallback = typeof settings.onFinish === "function" ? settings.onFinish : null;

    el.overlay.hidden = false;
    el.overlay.classList.remove("is-leaving");
    el.overlay.removeAttribute("aria-hidden");
    el.overlay.dataset.phase = "journey";
    el.overlay.dataset.reducedMotion = reducedMotion ? "true" : "false";
    el.year.textContent = String(YEAR_START);
    if (el.step) el.step.textContent = "1";
    if (el.remaining) el.remaining.textContent = String(YEAR_SPAN);
    el.caption.textContent = MILESTONES[0].label;
    el.copy.textContent = MILESTONES[0].copy;
    if (el.progress) el.progress.style.transform = "scaleX(0)";
    if (el.announcement) el.announcement.textContent = "";

    buildNodes();
    prepareArc();
    updateNodes(YEAR_START);
    updateMilestone(YEAR_START);
    if (el.skip && !el.skip.dataset.bound) {
      el.skip.dataset.bound = "true";
      el.skip.addEventListener("click", () => finish("skip"));
      el.overlay.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finish("skip");
        }
      });
    }
    setAppInert(true);
    document.body.classList.add("countdown-open");

    canvasCtx = null;
    if (!reducedMotion && el.canvas && typeof el.canvas.getContext === "function") {
      try {
        canvasCtx = el.canvas.getContext("2d");
      } catch (error) {
        canvasCtx = null;
      }
    }
    if (canvasCtx) resizeCanvas();

    window.requestAnimationFrame(() => {
      try {
        el.overlay.focus({ preventScroll: true });
      } catch (error) {
        /* Focus is optional; the skip button remains reachable by Tab. */
      }
    });

    startedAt = performance.now();
    lastFrame = startedAt;
    rafId = window.requestAnimationFrame(tick);
    safetyTimer = window.setTimeout(() => {
      if (running) finish("safety");
    }, DURATION_MS + 10000);

    return true;
  }

  function tick(now) {
    if (!running) return;
    const dt = Math.min(Math.max(now - lastFrame, 0), 32);
    lastFrame = now;
    const elapsed = Math.max(0, now - startedAt);
    const progress = Math.min(elapsed / DURATION_MS, 1);

    updateTimeline(progress);
    updateYear(progress);
    updatePhases(progress);
    if (!reducedMotion && canvasCtx) updateFireworks(now, dt);
    if (el.progress) el.progress.style.transform = `scaleX(${progress})`;

    if (progress >= 1) {
      finish("complete");
      return;
    }
    rafId = window.requestAnimationFrame(tick);
  }

  function finish(reason) {
    if (finished) return;
    finished = true;
    running = false;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(safetyTimer);
    stopParticles();
    if (el.overlay) el.overlay.classList.add("is-leaving");

    const delay = reducedMotion ? 0 : 420;
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      if (el.overlay) {
        el.overlay.hidden = true;
        el.overlay.classList.remove("is-leaving");
        el.overlay.removeAttribute("data-phase");
        el.overlay.setAttribute("aria-hidden", "true");
      }
      setAppInert(false);
      document.body.classList.remove("countdown-open");
      if (savedFocus && document.contains(savedFocus) && typeof savedFocus.focus === "function") {
        try {
          savedFocus.focus({ preventScroll: true });
        } catch (error) {
          /* The previous focus target may have disappeared; nothing else to do. */
        }
      }
      if (finishCallback) {
        try {
          finishCallback();
        } catch (error) {
          console.error("Aso AI 2027 prologue finish callback failed:", error);
        }
      }
    }, delay);
  }

  function cancel() {
    if (running || !finished) finish("cancel");
  }

  /* ---------------------------------------------------------------------
     Fireworks and confetti
     --------------------------------------------------------------------- */

  function resizeCanvas() {
    if (!el.canvas || !canvasCtx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasSize = { width: window.innerWidth, height: window.innerHeight, dpr };
    el.canvas.width = Math.max(1, Math.floor(canvasSize.width * dpr));
    el.canvas.height = Math.max(1, Math.floor(canvasSize.height * dpr));
    el.canvas.style.width = `${canvasSize.width}px`;
    el.canvas.style.height = `${canvasSize.height}px`;
    try {
      canvasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      canvasCtx.clearRect(0, 0, canvasSize.width, canvasSize.height);
    } catch (error) {
      /* A test stub may not implement setTransform; drawing still proceeds. */
    }
  }

  function celebrateStart() {
    if (reducedMotion || !canvasCtx) return;
    spawnBurst(canvasSize.width * 0.18, canvasSize.height * 0.34, 1.05);
    spawnBurst(canvasSize.width * 0.82, canvasSize.height * 0.28, 1.0);
    spawnBurst(canvasSize.width * 0.5, canvasSize.height * 0.16, 0.75);
    spawnConfetti(56);
    lastBurstAt = performance.now();
    nextBurstDelay = 620 + Math.random() * 420;
  }

  function spawnBurst(x, y, strength) {
    if (!canvasCtx) return;
    const count = Math.floor(54 + Math.random() * 58);
    const palette = FIREWORK_COLORS;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = (1.2 + Math.pow(Math.random(), 0.62) * 7.4) * (strength || 1);
      const life = 700 + Math.random() * 950;
      particles.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        maxLife: life,
        size: 0.85 + Math.random() * 1.9,
        color: palette[Math.floor(Math.random() * palette.length)],
        glow: Math.random() < 0.24
      });
    }
    flashes.push({
      x,
      y,
      radius: 0,
      life: 420,
      maxLife: 420,
      color: "#f6e3b0"
    });
    if (particles.length > MAX_PARTICLES) {
      particles.splice(0, particles.length - MAX_PARTICLES);
    }
  }

  function spawnConfetti(count) {
    if (!canvasCtx) return;
    const palette = CONFETTI_COLORS;
    for (let i = 0; i < count; i += 1) {
      confetti.push({
        x: Math.random() * canvasSize.width,
        y: -20 - Math.random() * canvasSize.height * 0.18,
        vx: (Math.random() - 0.5) * 0.55,
        vy: 1.1 + Math.random() * 1.7,
        rotation: Math.random() * TAU,
        spin: (Math.random() - 0.5) * 0.075,
        width: 3.5 + Math.random() * 5,
        height: 2 + Math.random() * 4,
        color: palette[Math.floor(Math.random() * palette.length)],
        alpha: 0.65 + Math.random() * 0.35
      });
    }
    if (confetti.length > MAX_CONFETTI) {
      confetti.splice(0, confetti.length - MAX_CONFETTI);
    }
  }

  function updateFireworks(now, dt) {
    if (!canvasCtx) return;
    const scale = Math.min(dt / 16.667, 2.5);

    if ((phase === "arrival" || phase === "celebration") && now - lastBurstAt > nextBurstDelay) {
      spawnBurst(
        canvasSize.width * (0.12 + Math.random() * 0.76),
        canvasSize.height * (0.12 + Math.random() * 0.48),
        0.8 + Math.random() * 0.45
      );
      lastBurstAt = now;
      nextBurstDelay = phase === "celebration"
        ? 430 + Math.random() * 360
        : 640 + Math.random() * 430;
    }

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const particle = particles[i];
      particle.px = particle.x;
      particle.py = particle.y;
      particle.vx *= Math.pow(DRAG, scale);
      particle.vy = particle.vy * Math.pow(DRAG, scale) + GRAVITY * scale;
      particle.x += particle.vx * scale;
      particle.y += particle.vy * scale;
      particle.life -= dt;
      if (particle.life <= 0 || particle.y > canvasSize.height + 50) {
        particles.splice(i, 1);
      }
    }

    for (let i = flashes.length - 1; i >= 0; i -= 1) {
      const flash = flashes[i];
      flash.life -= dt;
      flash.radius = 8 + (1 - Math.max(0, flash.life) / flash.maxLife) * 46;
      if (flash.life <= 0) flashes.splice(i, 1);
    }

    for (let i = confetti.length - 1; i >= 0; i -= 1) {
      const piece = confetti[i];
      piece.x += piece.vx * scale;
      piece.y += piece.vy * scale;
      piece.vy += 0.018 * scale;
      piece.rotation += piece.spin * scale;
      if (piece.y > canvasSize.height + 40) confetti.splice(i, 1);
    }

    canvasCtx.clearRect(0, 0, canvasSize.width, canvasSize.height);
    canvasCtx.globalCompositeOperation = "lighter";

    for (const flash of flashes) {
      const alpha = Math.max(0, flash.life / flash.maxLife);
      canvasCtx.globalAlpha = alpha * 0.5;
      canvasCtx.strokeStyle = flash.color;
      canvasCtx.lineWidth = 1.1;
      canvasCtx.beginPath();
      canvasCtx.arc(flash.x, flash.y, flash.radius, 0, TAU);
      canvasCtx.stroke();
    }

    for (const particle of particles) {
      const alpha = Math.max(0, Math.min(1, particle.life / particle.maxLife));
      canvasCtx.globalAlpha = alpha * 0.92;
      canvasCtx.strokeStyle = particle.color;
      canvasCtx.lineWidth = particle.size * (0.35 + alpha * 0.65);
      canvasCtx.beginPath();
      canvasCtx.moveTo(particle.px, particle.py);
      canvasCtx.lineTo(particle.x, particle.y);
      canvasCtx.stroke();
      canvasCtx.fillStyle = particle.color;
      canvasCtx.beginPath();
      canvasCtx.arc(particle.x, particle.y, particle.size * 0.55, 0, TAU);
      canvasCtx.fill();
      if (particle.glow) {
        canvasCtx.globalAlpha = alpha * 0.16;
        canvasCtx.beginPath();
        canvasCtx.arc(particle.x, particle.y, particle.size * 2.4, 0, TAU);
        canvasCtx.fill();
      }
    }

    canvasCtx.globalCompositeOperation = "source-over";
    for (const piece of confetti) {
      canvasCtx.globalAlpha = piece.alpha;
      canvasCtx.fillStyle = piece.color;
      canvasCtx.save();
      canvasCtx.translate(piece.x, piece.y);
      canvasCtx.rotate(piece.rotation);
      canvasCtx.fillRect(-piece.width / 2, -piece.height / 2, piece.width, piece.height);
      canvasCtx.restore();
    }
    canvasCtx.globalAlpha = 1;
  }

  function stopParticles() {
    particles = [];
    confetti = [];
    flashes = [];
    if (canvasCtx) {
      try {
        canvasCtx.clearRect(0, 0, canvasSize.width, canvasSize.height);
        canvasCtx.globalAlpha = 1;
        canvasCtx.globalCompositeOperation = "source-over";
      } catch (error) {
        /* Nothing to clean up in a stubbed canvas. */
      }
    }
  }

  window.addEventListener("resize", () => {
    if (running && !reducedMotion && canvasCtx) resizeCanvas();
  });

  document.addEventListener("visibilitychange", () => {
    if (!running) return;
    if (document.hidden) {
      hiddenAt = performance.now();
      window.clearTimeout(safetyTimer);
    } else if (hiddenAt) {
      startedAt += performance.now() - hiddenAt;
      hiddenAt = 0;
      lastFrame = performance.now();
      safetyTimer = window.setTimeout(() => {
        if (running) finish("safety");
      }, DURATION_MS + 10000);
    }
  });

  window.AsoCountdown2027 = {
    start: start,
    cancel: cancel,
    isRunning: () => running
  };
})();
