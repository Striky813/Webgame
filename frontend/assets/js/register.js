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
  form: document.querySelector("#register-form"),
  error: document.querySelector("#form-error"),
  button: document.querySelector("#submit-btn"),
  username: document.querySelector("#reg-username"),
  nickname: document.querySelector("#reg-nickname"),
  password: document.querySelector("#reg-password"),
  confirm: document.querySelector("#reg-confirm"),
};

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const PASSWORD_RE = /^[\x21-\x7E]{6,72}$/;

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

function checkUsername(final) {
  const value = els.username.value.trim();
  if (!value) {
    if (final) showFieldError(els.username, "请填写用户名");
    return false;
  }
  if (!USERNAME_RE.test(value)) {
    showFieldError(els.username, "3–20 位字母、数字或下划线");
    return false;
  }
  markFieldValid(els.username);
  return true;
}

function checkPassword(final) {
  const value = els.password.value;
  if (!value) {
    if (final) showFieldError(els.password, "请填写密码");
    return false;
  }
  if (!PASSWORD_RE.test(value)) {
    showFieldError(els.password, "6–72 位英文、数字或符号，不能包含中文和空格");
    return false;
  }
  markFieldValid(els.password);
  return true;
}

function checkConfirm(final) {
  const value = els.confirm.value;
  if (!value) {
    if (final) showFieldError(els.confirm, "请再次输入密码");
    return false;
  }
  if (value !== els.password.value) {
    showFieldError(els.confirm, "两次输入的密码不一致");
    return false;
  }
  markFieldValid(els.confirm);
  return true;
}

function validate() {
  const results = [checkUsername(true), checkPassword(true), checkConfirm(true)];
  if (results.includes(false)) {
    const first = els.form.querySelector(".field.is-invalid input");
    first?.focus({ preventScroll: false });
    shake(els.form);
    return false;
  }
  return true;
}

// 失焦时即时校验，输入时清除错误提示
els.username.addEventListener("blur", () => checkUsername(false));
els.password.addEventListener("blur", () => checkPassword(false));
els.confirm.addEventListener("blur", () => checkConfirm(false));
els.password.addEventListener("input", () => {
  if (els.confirm.value) checkConfirm(false);
  if (els.password.closest(".field")?.classList.contains("is-invalid")) checkPassword(false);
});

for (const input of [els.username, els.nickname, els.password, els.confirm]) {
  input.addEventListener("input", () => {
    if (input.closest(".field")?.classList.contains("is-invalid")) clearFieldError(input);
  });
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hideError();
  if (!validate()) return;

  const nickname = els.nickname.value.trim();
  const username = els.username.value.trim();
  const password = els.password.value;

  setLoading(els.button, true);
  try {
    await apiSend("/api/auth/register", {
      body: { username, password, nickname: nickname || undefined },
    });
    toast("账号创建成功，正在登录…", { kind: "success", duration: 1600 });
    window.setTimeout(() => {
      location.href = safeNext();
    }, 260);
  } catch (err) {
    showError(err.message);
    toast(err.message, { kind: "error" });
    // 服务端拒绝时清掉“已通过校验”的绿色描边
    for (const input of [els.username, els.password, els.confirm]) clearFieldError(input);
    shake(els.form);
    setLoading(els.button, false);
  }
});

initTopbar();

