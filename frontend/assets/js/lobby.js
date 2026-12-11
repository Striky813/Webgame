/**
 * 游戏大厅：从 /api/games 读取游戏列表并渲染卡片。
 * 游戏列表完全由后端注册表提供，前端不内置任何游戏信息。
 */

import { apiGet, setText } from "./api.js";
import { initTopbar } from "./auth.js";

const els = {
  grid: document.querySelector("#game-grid"),
  count: document.querySelector("#game-count"),
  empty: document.querySelector("#game-empty"),
  error: document.querySelector("#game-error"),
  errorText: document.querySelector("#game-error-text"),
  retry: document.querySelector("#retry-btn"),
  tpl: document.querySelector("#game-card-tpl"),
  healthDot: document.querySelector("#health-dot"),
  footerStatus: document.querySelector("#footer-status"),
};

const STATUS_TEXT = {
  available: "可进入",
  developing: "开发中",
  disabled: "已停用",
};

function playersLabel(game) {
  return game.min_players === game.max_players
    ? `${game.max_players} 人`
    : `${game.min_players}–${game.max_players} 人`;
}

function buildCard(game) {
  const node = els.tpl.content.firstElementChild.cloneNode(true);
  const link = node.querySelector(".game-cover");
  const img = node.querySelector("img");
  const status = node.querySelector(".game-status");

  link.href = `/game.html?slug=${encodeURIComponent(game.slug)}`;
  img.src = game.cover || "/assets/img/cover-placeholder.svg";
  img.alt = `${game.name} 封面`;
  setText(status, STATUS_TEXT[game.status] ?? game.status);
  status.classList.add(`is-${game.status}`);

  setText(node.querySelector(".game-title"), game.name);
  setText(node.querySelector(".game-players"), playersLabel(game));
  setText(node.querySelector(".game-summary"), game.summary || "暂无简介");
  setText(node.querySelector(".game-type"), game.type);
  setText(
    node.querySelector(".game-online"),
    game.online > 0 ? `${game.online} 人在玩` : "暂无人在玩",
  );
  return node;
}

function renderGames(games) {
  els.grid.replaceChildren();
  els.grid.setAttribute("aria-busy", "false");

  if (!games.length) {
    els.grid.classList.add("hidden");
    els.empty.classList.remove("hidden");
    setText(els.count, "");
    return;
  }

  els.empty.classList.add("hidden");
  els.grid.classList.remove("hidden");
  for (const game of games) els.grid.append(buildCard(game));
  setText(els.count, `共 ${games.length} 款`);
}

function renderError(err) {
  els.grid.replaceChildren();
  els.grid.classList.add("hidden");
  els.error.classList.remove("hidden");
  setText(
    els.errorText,
    err?.status === 0 ? "无法连接服务器，请确认服务已启动后重试。" : err.message,
  );
}

async function loadGames() {
  els.error.classList.add("hidden");
  try {
    const games = await apiGet("/api/games");
    renderGames(games);
  } catch (err) {
    console.error("[lobby] 加载游戏列表失败", err);
    renderError(err);
  }
}

async function checkHealth() {
  try {
    const meta = await apiGet("/api/meta");
    els.healthDot.dataset.state = "ok";
    setText(els.footerStatus, `${meta.name} · v${meta.version} · 服务正常`);
  } catch {
    els.healthDot.dataset.state = "err";
    setText(els.footerStatus, "服务暂时不可用");
  }
}

els.retry.addEventListener("click", loadGames);
loadGames();
checkHealth();

// 游客在大厅正文也提供一个明显的注册/登录入口
initTopbar().then((user) => {
  const guestActions = document.querySelector("#guest-actions");
  if (guestActions && !user) guestActions.classList.remove("hidden");
});
