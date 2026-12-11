import { apiSend } from "./api.js";
import { initTopbar } from "./auth.js";

const els = {
  form: document.querySelector("#login-form"),
  error: document.querySelector("#form-error"),
  button: document.querySelector("#submit-btn"),
};

function safeNext() {
  const next = new URLSearchParams(location.search).get("next");
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  return "/";
}

function showError(message) {
  els.error.textContent = message;
  els.error.classList.remove("hidden");
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  els.error.classList.add("hidden");

  const data = new FormData(els.form);
  const username = String(data.get("username") || "").trim();
  const password = String(data.get("password") || "");

  if (!username || !password) {
    showError("请输入用户名和密码");
    return;
  }

  els.button.disabled = true;
  els.button.textContent = "登录中…";
  try {
    await apiSend("/api/auth/login", { body: { username, password } });
    location.href = safeNext();
  } catch (err) {
    showError(err.message);
    els.button.disabled = false;
    els.button.textContent = "登录";
  }
});

initTopbar();
