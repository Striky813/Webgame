import { apiGet, apiSend } from "./api.js";
import {
  AVATAR_KEYS,
  createAvatar,
  initTopbar,
  loadMe,
  logout,
  renderTopbar,
} from "./auth.js";
import {
  clearFieldError,
  countUp,
  markFieldValid,
  setLoading,
  setStaggerIndex,
  shake,
  showFieldError,
  toast,
} from "./ui.js";
import "./fx.js";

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
  statGames: document.querySelector("#stat-games"),
  statWins: document.querySelector("#stat-wins"),
  statScore: document.querySelector("#stat-score"),
  statTime: document.querySelector("#stat-time"),
  historyList: document.querySelector("#history-list"),
  historyEmpty: document.querySelector("#history-empty"),
};

const state = { user: null, avatar: "default" };
const saved = { nickname: "", avatar: "default" };

const PASSWORD_RE = /^[\x21-\x7E]{6,72}$/;

// 「有未保存修改」提示，只在真的改动后出现
const dirtyHint = document.createElement("p");
dirtyHint.className = "field-hint hidden";
dirtyHint.textContent = "已修改，点击「保存资料」后生效";

function formatTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
}

function formatDuration(seconds) {
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}

function showError(el, message) {
  el.textContent = message;
  el.classList.remove("hidden");
}

function hide(el) {
  el.classList.add("hidden");
}

function previewAvatar(key, nickname) {
  els.headAvatar.replaceChildren(createAvatar(key, nickname, "xl"));
}

function refreshDirty() {
  const dirty = state.avatar !== saved.avatar || els.nickname.value.trim() !== saved.nickname;
  dirtyHint.classList.toggle("hidden", !dirty);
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
      // 即时预览：不等保存就先更新大图，并提示尚未保存
      previewAvatar(key, els.nickname.value.trim() || state.user.nickname);
      refreshDirty();
    });
    els.picker.append(button);
  }
  els.picker.after(dirtyHint);
}

function fill(user) {
  state.user = user;
  state.avatar = user.avatar || "default";
  saved.avatar = state.avatar;
  saved.nickname = user.nickname;

  previewAvatar(user.avatar, user.nickname);
  els.title.textContent = user.nickname;
  els.username.textContent = `@${user.username}`;
  els.nickname.value = user.nickname;
  els.infoUsername.textContent = user.username;
  els.infoCreated.textContent = formatTime(user.created_at);
  els.infoLastLogin.textContent = formatTime(user.last_login_at);
  renderPicker();
  refreshDirty();
}

els.nickname.addEventListener("input", () => {
  if (els.nickname.closest(".field")?.classList.contains("is-invalid")) {
    clearFieldError(els.nickname);
  }
  refreshDirty();
});

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hide(els.profileError);
  hide(els.profileOk);

  const nickname = els.nickname.value.trim();
  if (!nickname) {
    showFieldError(els.nickname, "昵称不能为空");
    els.nickname.focus();
    shake(els.form);
    return;
  }
  if (nickname.length > 20) {
    showFieldError(els.nickname, "昵称最多 20 个字符");
    els.nickname.focus();
    return;
  }
  markFieldValid(els.nickname);

  setLoading(els.saveBtn, true);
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
    toast("资料已保存", { kind: "success" });
  } catch (err) {
    showError(els.profileError, err.message);
    toast(err.message, { kind: "error" });
  } finally {
    setLoading(els.saveBtn, false);
  }
});

els.passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  hide(els.passwordError);
  hide(els.passwordOk);

  const data = new FormData(els.passwordForm);
  const current = String(data.get("current_password") || "");
  const next = String(data.get("new_password") || "");
  const currentInput = els.passwordForm.querySelector("[name=current_password]");
  const newInput = els.passwordForm.querySelector("[name=new_password]");

  if (!current || !next) {
    showError(els.passwordError, "请填写当前密码和新密码");
    if (!current) showFieldError(currentInput, "请填写当前密码");
    if (!next) showFieldError(newInput, "请填写新密码");
    shake(els.passwordForm);
    return;
  }
  if (!PASSWORD_RE.test(next)) {
    showFieldError(newInput, "6–72 位英文、数字或符号，不能包含中文和空格");
    newInput.focus();
    shake(els.passwordForm);
    return;
  }
  markFieldValid(currentInput);
  markFieldValid(newInput);

  setLoading(els.passwordBtn, true);
  try {
    await apiSend("/api/users/me/password", {
      body: { current_password: current, new_password: next },
    });
    els.passwordForm.reset();
    clearFieldError(currentInput);
    clearFieldError(newInput);
    els.passwordOk.textContent = "密码已更新，其它设备需要重新登录";
    els.passwordOk.classList.remove("hidden");
    toast("密码已更新", { kind: "success" });
  } catch (err) {
    showError(els.passwordError, err.message);
    toast(err.message, { kind: "error" });
  } finally {
    setLoading(els.passwordBtn, false);
  }
});

els.logoutBtn.addEventListener("click", () => logout());

async function loadRecords() {
  try {
    const [stats, history] = await Promise.all([
      apiGet("/api/users/me/stats"),
      apiGet("/api/users/me/history?limit=10"),
    ]);

    countUp(els.statGames, stats.games_played ?? 0);
    countUp(els.statWins, stats.wins ?? 0);
    countUp(els.statScore, stats.total_score ?? 0);
    const seconds = stats.total_seconds ?? 0;
    countUp(els.statTime, seconds, { format: (v) => formatDuration(Math.round(v)) });

    els.historyList.replaceChildren();
    els.historyEmpty.classList.toggle("hidden", history.length > 0);

    history.forEach((row, index) => {
      const item = document.createElement("li");
      item.className = "history-item";
      setStaggerIndex(item, index);

      const name = document.createElement("span");
      name.className = "history-game";
      name.textContent = row.game_name || row.game_slug;

      const result = document.createElement("span");
      result.className = `badge ${row.result === "win" ? "badge-win" : "badge-lose"}`;
      result.textContent = row.result === "win" ? "胜" : "负";

      const score = document.createElement("span");
      score.className = "history-score";
      score.textContent = `得分 ${row.score}`;

      const time = document.createElement("span");
      time.className = "history-time";
      time.textContent = formatTime(row.created_at);

      item.append(name, result, score, time);
      els.historyList.append(item);
    });
  } catch (err) {
    console.error("[profile] 战绩加载失败", err);
  }
}

async function main() {
  const user = await initTopbar();
  if (!user) {
    els.guest.classList.remove("hidden");
    return;
  }
  els.profile.classList.remove("hidden");
  fill(user);
  loadRecords();
  window.dispatchEvent(new Event("fx:refresh"));
}

main();

