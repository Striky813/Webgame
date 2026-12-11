import { apiSend } from "./api.js";
import { initTopbar } from "./auth.js";
import {
  clearFieldError,
  markFieldValid,
  setLoading,
  shake,
  showFieldError,
  toast,
} from "./ui.js";
import "./fx.js";

const els = {
  form: document.querySelector("#login-form"),
  error: document.querySelector("#form-error"),
  button: document.querySelector("#submit-btn"),
  username: document.querySelector("#login-username"),
  password: document.querySelector("#login-password"),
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

function hideError() {
  els.error.classList.add("hidden");
  els.error.textContent = "";
}

function validate() {
  let first = null;

  const username = els.username.value.trim();
  if (!username) {
    showFieldError(els.username, "请输入用户名");
    first = first || els.username;
  } else {
    markFieldValid(els.username);
  }

  const password = els.password.value;
  if (!password) {
    showFieldError(els.password, "请输入密码");
    first = first || els.password;
  } else {
    markFieldValid(els.password);
  }

  if (first) {
    first.focus({ preventScroll: false });
    shake(els.form);
    return false;
  }
  return true;
}

for (const input of [els.username, els.password]) {
  input.addEventListener("input", () => {
    if (input.closest(".field")?.classList.contains("is-invalid")) clearFieldError(input);
  });
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hideError();
  if (!validate()) return;

  const username = els.username.value.trim();
  const password = els.password.value;

  setLoading(els.button, true);
  try {
    await apiSend("/api/auth/login", { body: { username, password } });
    toast("登录成功，正在进入…", { kind: "success", duration: 1400 });
    window.setTimeout(() => {
      location.href = safeNext();
    }, 260);
  } catch (err) {
    showError(err.message);
    toast(err.message, { kind: "error" });
    // 服务端拒绝时不要保留“已通过校验”的绿色描边，避免和错误提示矛盾
    clearFieldError(els.username);
    clearFieldError(els.password);
    shake(els.form);
    setLoading(els.button, false);
    els.password.focus({ preventScroll: true });
    els.password.select();
  }
});

initTopbar();

