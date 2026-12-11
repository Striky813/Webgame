import { apiSend } from "./api.js";
import {
  AVATAR_KEYS,
  createAvatar,
  initTopbar,
  loadMe,
  logout,
  renderTopbar,
} from "./auth.js";

const els = {
  guest: document.querySelector("#guest-panel"),
  profile: document.querySelector("#profile"),
  headAvatar: document.querySelector("#profile-avatar"),
  title: document.querySelector("#profile-title"),
  username: document.querySelector("#profile-username"),
  form: document.querySelector("#profile-form"),
  nickname: document.querySelector("#profile-form [name=nickname]"),
  picker: document.querySelector("#avatar-picker"),
  profileError: document.querySelector("#profile-error"),
  profileOk: document.querySelector("#profile-ok"),
  saveBtn: document.querySelector("#save-btn"),
  infoUsername: document.querySelector("#info-username"),
  infoCreated: document.querySelector("#info-created"),
  infoLastLogin: document.querySelector("#info-last-login"),
  logoutBtn: document.querySelector("#logout-btn"),
  passwordForm: document.querySelector("#password-form"),
  passwordError: document.querySelector("#password-error"),
  passwordOk: document.querySelector("#password-ok"),
  passwordBtn: document.querySelector("#password-btn"),
};

const state = { user: null, avatar: "default" };

function formatTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
}

function showError(el, message) {
  el.textContent = message;
  el.classList.remove("hidden");
}

function hide(el) {
  el.classList.add("hidden");
}

function renderPicker() {
  els.picker.replaceChildren();
  for (const key of AVATAR_KEYS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "avatar-option";
    button.dataset.avatar = key;
    button.setAttribute("aria-label", `头像 ${key}`);
    button.setAttribute("aria-pressed", String(key === state.avatar));
    button.append(createAvatar(key, state.user.nickname, "lg"));
    button.addEventListener("click", () => {
      state.avatar = key;
      for (const option of els.picker.querySelectorAll(".avatar-option")) {
        option.setAttribute("aria-pressed", String(option.dataset.avatar === key));
      }
    });
    els.picker.append(button);
  }
}

function fill(user) {
  state.user = user;
  state.avatar = user.avatar || "default";

  els.headAvatar.replaceChildren(createAvatar(user.avatar, user.nickname, "xl"));
  els.title.textContent = user.nickname;
  els.username.textContent = `@${user.username}`;
  els.nickname.value = user.nickname;
  els.infoUsername.textContent = user.username;
  els.infoCreated.textContent = formatTime(user.created_at);
  els.infoLastLogin.textContent = formatTime(user.last_login_at);
  renderPicker();
}

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hide(els.profileError);
  hide(els.profileOk);

  const nickname = els.nickname.value.trim();
  if (!nickname) {
    showError(els.profileError, "昵称不能为空");
    return;
  }

  els.saveBtn.disabled = true;
  els.saveBtn.textContent = "保存中…";
  try {
    const data = await apiSend("/api/users/me", {
      method: "PATCH",
      body: { nickname, avatar: state.avatar },
    });
    await loadMe(true);
    renderTopbar();
    fill(data.user);
    els.profileOk.textContent = "资料已保存";
    els.profileOk.classList.remove("hidden");
  } catch (err) {
    showError(els.profileError, err.message);
  } finally {
    els.saveBtn.disabled = false;
    els.saveBtn.textContent = "保存资料";
  }
});

els.passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  hide(els.passwordError);
  hide(els.passwordOk);

  const data = new FormData(els.passwordForm);
  const current = String(data.get("current_password") || "");
  const next = String(data.get("new_password") || "");
  if (!current || !next) {
    showError(els.passwordError, "请填写当前密码和新密码");
    return;
  }

  els.passwordBtn.disabled = true;
  els.passwordBtn.textContent = "更新中…";
  try {
    await apiSend("/api/users/me/password", {
      body: { current_password: current, new_password: next },
    });
    els.passwordForm.reset();
    els.passwordOk.textContent = "密码已更新，其它设备需要重新登录";
    els.passwordOk.classList.remove("hidden");
  } catch (err) {
    showError(els.passwordError, err.message);
  } finally {
    els.passwordBtn.disabled = false;
    els.passwordBtn.textContent = "更新密码";
  }
});

els.logoutBtn.addEventListener("click", () => logout());

async function main() {
  const user = await initTopbar();
  if (!user) {
    els.guest.classList.remove("hidden");
    return;
  }
  els.profile.classList.remove("hidden");
  fill(user);
}

main();
