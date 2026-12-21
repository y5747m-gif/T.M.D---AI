"use strict";
(function () {
  const landing = document.getElementById("premiumLanding");
  const app = document.getElementById("appContainer");
  const reportProgress = (value) => {
    if (typeof window.__tmdBootProgress === "function") window.__tmdBootProgress(value);
  };

  const openApp = (message) => {
    if (landing) landing.hidden = true;
    if (app) {
      app.hidden = false;
      app.inert = false;
    }
    window.scrollTo(0, 0);
    const input = document.getElementById("input");
    if (input) {
      if (typeof message === "string" && message.trim()) {
        input.value = message.trim();
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      input.focus();
    }
  };

  document.querySelectorAll("[data-open-app]").forEach((button) => {
    button.addEventListener("click", () => openApp());
  });

  const compose = document.getElementById("premiumCompose");
  if (compose) {
    compose.addEventListener("submit", (event) => {
      event.preventDefault();
      openApp(document.getElementById("premiumInput")?.value || "");
    });
  }

  const replay = document.getElementById("landingReplay");
  if (replay) {
    replay.addEventListener("click", () => {
      if (window.AsoCountdown2027 && typeof window.AsoCountdown2027.start === "function") {
        window.AsoCountdown2027.start({ replay: true });
      } else {
        openApp();
      }
    });
  }

  reportProgress(60);
})();
