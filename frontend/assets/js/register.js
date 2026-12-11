import { apiSend } from "./api.js";
import { initTopbar } from "./auth.js";

const els = {
  form: document.querySelector("#register-form"),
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
  const nickname = String(data.get("nickname") || "").trim();
  const password = String(data.get("password") || "");
  const confirm = String(data.get("confirm") || "");

  if (!username || !password) {
    showError("请填写用户名和密码");
    return;
  }
  if (password !== confirm) {
    showError("两次输入的密码不一致");
    return;
  }

  els.button.disabled = true;
  els.button.textContent = "创建中…";
  try {
    await apiSend("/api/auth/register", {
      body: { username, password, nickname: nickname || undefined },
    });
    location.href = safeNext();
  } catch (err) {
    showError(err.message);
    els.button.disabled = false;
    els.button.textContent = "创建账号";
  }
});

initTopbar();
