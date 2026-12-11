"use strict";

(function initYearCountdown() {
  if (typeof document === "undefined") return;
  const root = document.getElementById("yearCountdown");
  if (!root) return;

  const output = Object.fromEntries(
    ["days", "hours", "minutes", "seconds"].map((unit) => [unit, root.querySelector(`[data-countdown-unit="${unit}"]`)])
  );
  const caption = root.querySelector("[data-countdown-caption]");
  const targetYear = Number(root.dataset.targetYear) || 2027;
  const target = new Date(targetYear, 0, 1, 0, 0, 0, 0);
  const format = new Intl.NumberFormat("en", { minimumIntegerDigits: 2, useGrouping: false });
  let interval = 0;

  function render() {
    let remaining = Math.max(0, target.getTime() - Date.now());
    const totalSeconds = Math.floor(remaining / 1000);
    const days = Math.floor(totalSeconds / 86400);
    remaining = totalSeconds % 86400;
    const hours = Math.floor(remaining / 3600);
    remaining %= 3600;
    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;

    for (const [unit, value] of Object.entries({ days, hours, minutes, seconds })) {
      if (output[unit]) output[unit].textContent = unit === "days" ? String(value) : format.format(value);
    }
    if (target.getTime() <= Date.now()) {
      root.classList.add("is-complete");
      if (caption) caption.textContent = `أهلًا بعام ${targetYear} — بداية حكاية جديدة.`;
      window.clearInterval(interval);
    }
  }

  render();
  interval = window.setInterval(render, 1000);
})();
