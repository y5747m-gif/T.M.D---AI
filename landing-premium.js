"use strict";
(function () {
  const landing = document.getElementById("premiumLanding");
  const app = document.getElementById("appContainer");
  const openApp = (message) => {
    landing.hidden = true;
    app.hidden = false;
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
  document.querySelectorAll("[data-open-app]").forEach(button => button.addEventListener("click", () => openApp()));
  document.getElementById("premiumCompose").addEventListener("submit", event => {
    event.preventDefault();
    openApp(document.getElementById("premiumInput").value);
  });
  document.getElementById("landingReplay").addEventListener("click", () => window.AsoCountdown2027?.start({ replay: true }));
})();
