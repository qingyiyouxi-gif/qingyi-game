// Registration consent UI and guard. Kept separate from app.js so legal links remain available
// even if the main application module is delayed by a third-party SDK.
(() => {
  const form = document.getElementById("authForm");
  const wrap = document.getElementById("authLegalConsentWrap");
  const checkbox = document.getElementById("authLegalConsent");
  const message = document.getElementById("authMessage");
  if (!form || !wrap || !checkbox) return;

  const isSignupMode = () => Boolean(
    document.querySelector('[data-auth-mode="signup"].active')
  );

  const syncConsentVisibility = () => {
    const required = isSignupMode();
    wrap.hidden = !required;
    checkbox.required = required;
    checkbox.setAttribute("aria-required", String(required));
    if (!required) checkbox.checked = false;
  };

  document.addEventListener("click", event => {
    const modeButton = event.target.closest?.("[data-auth-mode]");
    if (!modeButton) return;
    // app.js updates the .active class on the mode button at the target phase.
    queueMicrotask(syncConsentVisibility);
  });

  form.addEventListener("submit", event => {
    if (!isSignupMode() || checkbox.checked) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (message) {
      message.textContent = "请先阅读并勾选同意《服务条款》和《隐私政策》，再创建账号。";
      message.classList.add("error");
    }
    checkbox.focus();
  }, true);

  checkbox.addEventListener("change", () => {
    if (message && checkbox.checked) {
      message.textContent = "";
      message.classList.remove("error");
    }
  });

  syncConsentVisibility();
})();
