(function () {
  "use strict";

  const scriptTag = document.currentScript;
  const mode = scriptTag ? scriptTag.dataset.mode : "login";

  const themeToggle = document.getElementById("authThemeToggle");
  const themeIcon = document.getElementById("authThemeIcon");

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("nexora_theme", theme);
    const iconPath = theme === "dark"
      ? '<path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'
      : '<circle cx="12" cy="12" r="5" stroke="currentColor" stroke-width="2"/><path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
    if (themeIcon) themeIcon.innerHTML = iconPath;
  }

  (function initTheme() {
    const saved = localStorage.getItem("nexora_theme");
    if (saved) {
      applyTheme(saved);
    } else {
      const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
      applyTheme(prefersLight ? "light" : "dark");
    }
  })();

  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
    });
  }

  function setLoading(isLoading, submitBtn) {
    const label = submitBtn.querySelector(".btn-label");
    const spinner = submitBtn.querySelector(".btn-spinner");
    submitBtn.disabled = isLoading;
    if (spinner) spinner.hidden = !isLoading;
    if (label) label.style.opacity = isLoading ? "0" : "1";
  }

  function showError(message) {
    const el = document.getElementById("authError");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function hideError() {
    const el = document.getElementById("authError");
    if (el) el.hidden = true;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    hideError();

    const form = e.target;
    const submitBtn = document.getElementById("submitBtn");
    setLoading(true, submitBtn);

    const payload = {};
    if (mode === "signup") {
      payload.name = document.getElementById("name").value.trim();
    }
    payload.email = document.getElementById("email").value.trim();
    payload.password = document.getElementById("password").value;

    const endpoint = mode === "signup" ? "/auth/signup" : "/auth/login";

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        showError(data.message || "Something went wrong. Please try again.");
        setLoading(false, submitBtn);
        return;
      }

      window.location.href = "/";
    } catch (err) {
      showError("Could not reach the server. Please check your connection.");
      setLoading(false, submitBtn);
    }
  }

  const form = document.getElementById(mode === "signup" ? "signupForm" : "loginForm");
  if (form) form.addEventListener("submit", handleSubmit);
})();