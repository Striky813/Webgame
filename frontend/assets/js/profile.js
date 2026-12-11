import { apiGet, apiSend } from "./api.js";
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
  statGames: document.querySelector("#stat-games"),
  statWins: document.querySelector("#stat-wins"),
  statScore: document.querySelector("#stat-score"),
  statTime: document.querySelector("#stat-time"),
  historyList: document.querySelector("#history-list"),
  historyEmpty: document.querySelector("#history-empty"),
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

async function loadRecords() {
  try {
    const [stats, history] = await Promise.all([
      apiGet("/api/users/me/stats"),
      apiGet("/api/users/me/history?limit=10"),
    ]);

    els.statGames.textContent = String(stats.games_played ?? 0);
    els.statWins.textContent = String(stats.wins ?? 0);
    els.statScore.textContent = String(stats.total_score ?? 0);
    const seconds = stats.total_seconds ?? 0;
    els.statTime.textContent =
      seconds < 60
        ? `${seconds} 秒`
        : seconds < 3600
          ? `${Math.round(seconds / 60)} 分钟`
          : `${(seconds / 3600).toFixed(1)} 小时`;

    els.historyList.replaceChildren();
    els.historyEmpty.classList.toggle("hidden", history.length > 0);

    for (const row of history) {
      const item = document.createElement("li");
      item.className = "history-item";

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
    }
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
}

main();
