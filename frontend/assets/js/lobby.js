/**
 * 游戏大厅：从 /api/games 读取游戏列表并渲染海报式卡片。
 * 游戏列表完全由后端注册表提供，前端不内置任何游戏信息。
 */

import { apiGet, setText } from "./api.js";
import { initTopbar } from "./auth.js";
import { countUp, setLoading, setStaggerIndex, toast } from "./ui.js";
import "./fx.js";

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
  statGames: document.querySelector("#stat-games"),
  statOnline: document.querySelector("#stat-online"),
  orbitGames: document.querySelector("#orbit-games"),
  ticker: document.querySelector("#ticker-track"),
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

function revealOnLoad(img) {
  const reveal = () => img.classList.add("is-loaded");
  if (img.complete && img.naturalWidth) reveal();
  else img.addEventListener("load", reveal, { once: true });
}

function buildCard(game, index) {
  const node = els.tpl.content.firstElementChild.cloneNode(true);
  const link = node.querySelector(".game-card-link");
  const img = node.querySelector(".game-cover");
  const status = node.querySelector(".game-status");

  setStaggerIndex(node, index);
  node.dataset.online = game.online > 0 ? "1" : "0";

  link.href = `/game.html?slug=${encodeURIComponent(game.slug)}`;
  link.setAttribute("aria-label", `${game.name} — ${playersLabel(game)}`);
  img.src = game.cover || "/assets/img/cover-placeholder.svg";
  img.alt = `${game.name} 封面`;
  revealOnLoad(img);
  setText(status, STATUS_TEXT[game.status] ?? game.status);
  status.classList.add(`is-${game.status}`);

  setText(node.querySelector(".game-players"), playersLabel(game));
  setText(node.querySelector(".game-title"), game.name);
  setText(node.querySelector(".game-summary"), game.summary || "暂无简介");
  setText(node.querySelector(".game-type"), game.type);
  setText(
    node.querySelector(".game-online"),
    game.online > 0 ? `${game.online} 人在玩` : "暂无人在玩",
  );
  return node;
}

function updateStats(games) {
  const online = games.reduce((sum, game) => sum + (Number(game.online) || 0), 0);
  if (els.statGames) countUp(els.statGames, games.length);
  if (els.statOnline) countUp(els.statOnline, online);
  if (els.orbitGames) countUp(els.orbitGames, games.length);
}

/** 顶部滚动条：用真实游戏数据拼出两条相同内容，实现无缝循环。 */
function renderTicker(games) {
  if (!els.ticker) return;
  if (!games.length) {
    els.ticker.replaceChildren();
    return;
  }
  const build = () =>
    games.map((game) => {
      const item = document.createElement("span");
      item.className = "ticker-item";
      const dot = document.createElement("i");
      dot.className = game.online > 0 ? "ticker-dot" : "ticker-dot is-idle";
      const text = document.createElement("span");
      text.textContent = game.online > 0
        ? `${game.name} — ${game.online} 人在玩`
        : `${game.name} — 暂无人在玩`;
      item.append(dot, text);
      return item;
    });
  els.ticker.replaceChildren(...build(), ...build());
}

function renderGames(games) {
  els.grid.replaceChildren();
  els.grid.setAttribute("aria-busy", "false");

  if (!games.length) {
    els.grid.classList.add("hidden");
    els.empty.classList.remove("hidden");
    setText(els.count, "");
    updateStats(games);
    renderTicker(games);
    return;
  }

  els.empty.classList.add("hidden");
  els.grid.classList.remove("hidden");
  games.forEach((game, index) => els.grid.append(buildCard(game, index)));
  setText(els.count, `共 ${games.length} 款`);
  updateStats(games);
  renderTicker(games);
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

async function loadGames({ notify = false } = {}) {
  const wasErrorVisible = !els.error.classList.contains("hidden");
  els.error.classList.add("hidden");
  if (wasErrorVisible) setLoading(els.retry, true);
  try {
    const games = await apiGet("/api/games");
    renderGames(games);
    if (notify) toast("游戏列表已更新", { kind: "success" });
  } catch (err) {
    console.error("[lobby] 加载游戏列表失败", err);
    renderError(err);
    if (notify) toast("刷新失败，请检查网络后重试", { kind: "error" });
  } finally {
    if (wasErrorVisible) setLoading(els.retry, false);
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

els.retry.addEventListener("click", () => loadGames({ notify: true }));
loadGames();
checkHealth();

// 游客在大厅正文也提供一个明显的注册/登录入口
initTopbar().then((user) => {
  const guestActions = document.querySelector("#guest-actions");
  if (guestActions && !user) guestActions.classList.remove("hidden");
});
