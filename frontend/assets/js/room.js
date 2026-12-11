/**
 * 房间页：WebSocket 实时同步 + 断线重连 + 游戏模块挂载。
 *
 * 游戏模块约定（与文档一致）：
 *   import(`/games/<slug>/game.js`) 后调用
 *   mount(container, context) / onMessage(message) / unmount()
 * 平台只负责加载、消息转发与结果展示，游戏规则由服务端插件负责。
 */

import { createAvatar, initTopbar, getUser } from "./auth.js";
import { copyText, setButtonLabel, setLoading, setStatusPill, setStaggerIndex, toast } from "./ui.js";
import "./fx.js";

const params = new URLSearchParams(location.search);
const ROOM_ID = (params.get("id") || params.get("room") || "").trim().toUpperCase();

const els = {
  view: document.querySelector("#room-view"),
  loading: document.querySelector("#room-loading"),
  error: document.querySelector("#room-error"),
  errorTitle: document.querySelector("#room-error-title"),
  errorText: document.querySelector("#room-error-text"),
  back: document.querySelector("#back-link"),
  title: document.querySelector("#room-title"),
  code: document.querySelector("#room-code"),
  status: document.querySelector("#room-status"),
  copy: document.querySelector("#copy-btn"),
  leave: document.querySelector("#leave-btn"),
  banner: document.querySelector("#conn-banner"),
  bannerText: document.querySelector("#conn-text"),
  reconnect: document.querySelector("#reconnect-btn"),
  players: document.querySelector("#player-list"),
  playerCount: document.querySelector("#player-count"),
  start: document.querySelector("#start-btn"),
  startHint: document.querySelector("#start-hint"),
  chatLog: document.querySelector("#chat-log"),
  chatForm: document.querySelector("#chat-form"),
  chatInput: document.querySelector("#chat-input"),
  chatSend: document.querySelector("#chat-send"),
  connState: document.querySelector("#conn-state"),
  grid: document.querySelector(".room-grid"),
  gameStage: document.querySelector("#game-stage"),
  gameContainer: document.querySelector("#game-container"),
  gameLoading: document.querySelector("#game-loading"),
  gameStatus: document.querySelector("#game-status"),
  gameHint: document.querySelector("#game-hint"),
  exitGame: document.querySelector("#exit-game-btn"),
  gameResult: document.querySelector("#game-result"),
  resultTitle: document.querySelector("#result-title"),
  resultList: document.querySelector("#result-list"),
  playAgain: document.querySelector("#play-again-btn"),
  backRoom: document.querySelector("#back-room-btn"),
};

const state = {
  room: null,
  me: null,
  ws: null,
  closedByUs: false,
  attempts: 0,
  retryTimer: null,
  heartbeat: null,
  fatal: false,
  module: null,
  moduleSlug: null,
  lastState: null,
  entering: false,
  hadDisconnect: false,
};

const STATUS_TEXT = { waiting: "等待中", playing: "游戏中", finished: "已结束" };

let playerKeys = "";
const knownPlayers = new Set();
let copyTimer = null;

function fatal(title, text) {
  state.fatal = true;
  els.loading?.classList.add("hidden");
  els.view.classList.add("hidden");
  els.error.classList.remove("hidden");
  els.errorTitle.textContent = title;
  els.errorText.textContent = text;
  if (state.ws) {
    state.closedByUs = true;
    state.ws.close();
  }
}

function setConnection(kind, text, { closed = false } = {}) {
  const label = { online: "已连接", connecting: "连接中…", offline: "已断开" }[kind] || "";
  els.connState.textContent = text || label;

  els.banner.classList.toggle("is-closed", closed);
  if (kind === "offline") {
    els.banner.classList.remove("hidden");
    els.bannerText.textContent = text || "连接已断开，正在重连…";
  } else {
    els.banner.classList.add("hidden");
  }
  els.chatInput.disabled = kind !== "online";
  els.chatSend.disabled = kind !== "online";
}

function renderSystem(text) {
  const line = document.createElement("p");
  line.className = "chat-system";
  line.textContent = text;
  els.chatLog.append(line);
  trimChat();
}

function renderChat(message, { animate = true } = {}) {
  const mine = state.me && message.user_id === state.me.id;
  const wrap = document.createElement("div");
  wrap.className = `chat-line${mine ? " is-mine" : ""}`;
  if (!animate) wrap.style.animation = "none";

  const meta = document.createElement("span");
  meta.className = "chat-meta";
  meta.textContent = `${message.nickname} · ${message.at || ""}`;

  const bubble = document.createElement("p");
  bubble.className = "chat-bubble";
  bubble.textContent = message.text;

  wrap.append(meta, bubble);
  els.chatLog.append(wrap);
  trimChat();
}

function trimChat() {
  while (els.chatLog.childElementCount > 200) els.chatLog.firstElementChild.remove();
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
}

function playerKey(player) {
  const me = state.me && player.user_id === state.me.id ? "me" : "";
  return [player.user_id, player.is_host ? "h" : "", player.connected ? "c" : "d", me].join(":");
}

function buildPlayerTile(player) {
  const isMe = Boolean(state.me && player.user_id === state.me.id);
  const isNew = !knownPlayers.has(player.user_id);
  knownPlayers.add(player.user_id);

  const tile = document.createElement("div");
  tile.className = "player-tile";
  tile.dataset.uid = String(player.user_id);
  tile.title = player.nickname;
  if (isMe) tile.classList.add("is-me");
  if (!player.connected) tile.classList.add("is-offline");
  if (isNew) tile.classList.add("is-new");

  const nameRow = document.createElement("div");
  nameRow.className = "player-name-row";

  const name = document.createElement("span");
  name.className = "player-name";
  name.textContent = player.nickname;
  nameRow.append(name);

  const tags = document.createElement("div");
  tags.className = "player-tags";
  if (isMe) {
    const tag = document.createElement("span");
    tag.className = "badge";
    tag.textContent = "你";
    tags.append(tag);
  }
  if (player.is_host) {
    const tag = document.createElement("span");
    tag.className = "badge badge-host";
    tag.textContent = "房主";
    tags.append(tag);
  }
  if (!player.connected) {
    const tag = document.createElement("span");
    tag.className = "badge badge-offline";
    tag.textContent = "重连中";
    tags.append(tag);
  }
  if (!tags.childElementCount) {
    const tag = document.createElement("span");
    tag.className = "badge";
    tag.textContent = "已就绪";
    tags.append(tag);
  }

  const info = document.createElement("div");
  info.className = "player-info";
  info.append(nameRow, tags);

  tile.append(createAvatar(player.avatar, player.nickname, "md"), info);
  return tile;
}

function buildEmptyTile() {
  const tile = document.createElement("div");
  tile.className = "player-tile is-empty";
  tile.textContent = "等待玩家";
  return tile;
}

function renderPlayers() {
  if (!state.room) return;
  const players = state.room.players || [];
  const capacity = Math.max(players.length, Number(state.room.max_players) || players.length);

  // 只在成员/角色/连接状态变化时重建，避免每次广播都重播入场动画
  const keys = `${players.map(playerKey).join("|")}#${capacity}`;
  if (keys !== playerKeys) {
    playerKeys = keys;
    const tiles = players.map(buildPlayerTile);
    for (let i = players.length; i < capacity; i += 1) tiles.push(buildEmptyTile());
    els.players.replaceChildren(...tiles);
  }

  els.playerCount.textContent = `${players.length}/${state.room.max_players}`;
  setStatusPill(els.status, state.room.status, STATUS_TEXT[state.room.status] || state.room.status);

  const isHost = Boolean(state.me && players.some((p) => p.user_id === state.me.id && p.is_host));
  const needed = Math.max(2, state.room.min_players);
  const enough = players.length >= needed;
  els.start.classList.toggle("hidden", !isHost);
  els.start.disabled = !isHost || state.room.status === "playing" || !enough;
  if (!isHost) {
    els.startHint.textContent = state.room.status === "finished" ? "等待房主再来一局" : "等待房主开始游戏";
  } else if (!enough) {
    els.startHint.textContent = `至少需要 ${needed} 人`;
  } else if (state.room.status === "finished") {
    els.startHint.textContent = "本局已结束，可以再来一局";
  } else {
    els.startHint.textContent = "";
  }
}

function applyRoom(room) {
  state.room = room;
  els.loading?.classList.add("hidden");
  els.error.classList.add("hidden");
  els.view.classList.remove("hidden");
  els.title.textContent = room.game_name;
  els.code.textContent = room.id;
  els.back.href = `/game.html?slug=${encodeURIComponent(room.game_slug)}`;
  document.title = `${room.id} · ${room.game_name}`;
  renderPlayers();
  window.dispatchEvent(new Event("fx:refresh"));
}

// ---------- 游戏模块 ----------
async function unmountGame() {
  if (state.module) {
    try {
      await state.module.unmount();
    } catch (err) {
      console.error("[game] unmount 失败", err);
    }
  }
  state.module = null;
  state.moduleSlug = null;
  state.lastState = null;
  // 只移除游戏模块自己的节点，保留结果浮层
  for (const node of els.gameContainer.querySelectorAll(".game-wrap")) node.remove();
  els.gameResult.classList.add("hidden");
  els.exitGame.hidden = true;
  els.gameLoading?.classList.add("hidden");
}

async function enterGame(gameState) {
  const room = state.room;
  if (!room) return;

  if (state.entering) {
    if (gameState && state.module) state.module.onMessage({ type: "game_state", state: gameState });
    return;
  }
  state.entering = true;
  try {
    els.view.classList.add("is-playing");
    els.grid.classList.add("hidden");
    els.gameStage.classList.remove("hidden");
    els.gameResult.classList.add("hidden");
    els.exitGame.hidden = true;
    setStatusPill(els.gameStatus, "playing", "游戏中");

    if (!state.module || state.moduleSlug !== room.game_slug) {
      await unmountGame();
      els.gameLoading?.classList.remove("hidden");
      try {
        const mod = await import(`/games/${room.game_slug}/game.js`);
        state.module = mod;
        state.moduleSlug = room.game_slug;
        await mod.mount(els.gameContainer, {
          send: (data) => send({ type: "game", data }),
          user: state.me,
          room,
        });
        els.gameLoading?.classList.add("hidden");
      } catch (err) {
        console.error("[game] 模块加载失败", err);
        els.gameLoading?.classList.add("hidden");
        els.gameHint.textContent = "游戏模块加载失败，请刷新重试";
        toast("游戏模块加载失败，请刷新重试", { kind: "error" });
        state.module = null;
        return;
      }
    }

    if (gameState) {
      state.lastState = gameState;
      state.module.onMessage({ type: "game_state", state: gameState });
    }
  } finally {
    state.entering = false;
    setLoading(els.start, false);
  }
}

function backToRoom() {
  els.view.classList.remove("is-playing");
  els.gameStage.classList.add("hidden");
  els.grid.classList.remove("hidden");
  unmountGame();
  renderPlayers();
}

function showResults(results, reason) {
  els.gameResult.classList.remove("hidden");
  els.exitGame.hidden = false;
  els.resultList.replaceChildren();

  const mine = state.me ? results.find((r) => r.user_id === state.me.id) : null;
  const rank = mine ? mine.rank : null;
  els.resultTitle.textContent =
    rank === 1 ? "你赢了！" : reason === "time" ? "时间到" : "本局结束";

  results.forEach((row, index) => {
    const item = document.createElement("li");
    item.className = "result-item";
    item.dataset.rank = String(row.rank);
    setStaggerIndex(item, index);
    if (state.me && row.user_id === state.me.id) item.classList.add("is-me");

    const place = document.createElement("span");
    place.className = "result-rank";
    place.textContent = `#${row.rank}`;

    const name = document.createElement("span");
    name.className = "result-name";
    name.textContent = row.nickname + (state.me && row.user_id === state.me.id ? "（你）" : "");

    const score = document.createElement("span");
    score.className = "result-score";
    if (row.unit) {
      score.textContent = `${row.score} ${row.unit}`;
    } else {
      score.textContent = row.alive ? `${row.score} 分 · 存活` : `${row.score} 分`;
    }

    item.append(place, name, score);
    els.resultList.append(item);
  });

  const isHost = Boolean(
    state.me && state.room && state.room.players.some((p) => p.user_id === state.me.id && p.is_host),
  );
  els.playAgain.hidden = !isHost;
  setLoading(els.playAgain, false);
  setStatusPill(els.gameStatus, "finished", "已结束");
}

function onMessage(raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }

  switch (msg.type) {
    case "welcome":
      applyRoom(msg.room);
      setConnection("online");
      els.chatLog.replaceChildren();
      for (const chat of msg.chat || []) renderChat(chat, { animate: false });
      if (msg.joined) renderSystem("你已加入房间");
      if (msg.room.status === "playing" && msg.game_state) {
        enterGame(msg.game_state);
      }
      break;

    case "player_joined":
      if (state.room) {
        const list = state.room.players;
        if (!list.some((p) => p.user_id === msg.player.user_id)) list.push(msg.player);
        renderPlayers();
        renderSystem(`${msg.player.nickname} 加入了房间`);
      }
      break;

    case "player_reconnected":
      if (state.room) {
        const existing = state.room.players.find((p) => p.user_id === msg.player.user_id);
        if (existing) Object.assign(existing, msg.player);
        else state.room.players.push(msg.player);
        renderPlayers();
        renderSystem(`${msg.player.nickname} 重新连接`);
      }
      break;

    case "player_disconnected":
      if (state.room) {
        const existing = state.room.players.find((p) => p.user_id === msg.user_id);
        if (existing) existing.connected = false;
        renderPlayers();
        renderSystem(`${msg.nickname} 暂时断线`);
      }
      break;

    case "player_left":
      if (state.room) {
        state.room.players = state.room.players.filter((p) => p.user_id !== msg.user_id);
        renderPlayers();
        renderSystem(`${msg.nickname} 离开了房间`);
      }
      break;

    case "host_changed":
      if (state.room) {
        for (const p of state.room.players) p.is_host = p.user_id === msg.user_id;
        state.room.host_nickname = msg.nickname;
        renderPlayers();
        renderSystem(`${msg.nickname} 成为新房主`);
      }
      break;

    case "chat":
      renderChat(msg);
      break;

    case "game_started":
      if (state.room) state.room.status = "playing";
      renderPlayers();
      renderSystem("游戏开始了");
      enterGame();
      break;

    case "game_state":
      if (state.module) {
        state.lastState = msg.state;
        state.module.onMessage(msg);
      } else if (state.room && state.room.status === "playing") {
        enterGame(msg.state);
      }
      break;

    case "game_over":
      if (state.room) state.room.status = "finished";
      if (state.module) state.module.onMessage(msg);
      renderPlayers();
      renderSystem("本局结束");
      showResults(msg.results || [], msg.reason);
      break;

    case "game_event":
      // 游戏自定义事件（例如 3D 竞技场的延迟探测回包）
      if (state.module) state.module.onMessage(msg);
      break;

    case "pong":
      break;

    case "error":
      setLoading(els.start, false);
      setLoading(els.playAgain, false);
      if (msg.code === "unauthorized") {
        fatal("需要登录", "登录状态已失效，请重新登录。");
      } else if (msg.code === "not_found") {
        fatal("房间不存在", "房间可能已解散，返回大厅重新创建。");
      } else if (msg.code === "room_full") {
        fatal("房间已满", "换一个房间试试吧。");
      } else {
        els.startHint.textContent = msg.message;
        toast(msg.message, { kind: "error" });
      }
      break;

    case "room_closed":
      state.closedByUs = true;
      setConnection("offline", "房间已解散", { closed: true });
      toast("房间已解散，即将返回游戏页", { kind: "info" });
      unmountGame();
      els.start.disabled = true;
      els.chatInput.disabled = true;
      els.chatSend.disabled = true;
      window.setTimeout(() => {
        if (state.room) location.href = `/game.html?slug=${encodeURIComponent(state.room.game_slug)}`;
        else location.href = "/";
      }, 1800);
      break;

    default:
      break;
  }
}

function connect() {
  if (state.closedByUs || state.fatal) return;
  clearTimeout(state.retryTimer);

  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws/rooms/${encodeURIComponent(ROOM_ID)}`);
  state.ws = ws;
  setConnection("connecting");

  ws.addEventListener("open", () => {
    state.attempts = 0;
    setConnection("online");
    setLoading(els.reconnect, false);
    if (state.hadDisconnect) {
      state.hadDisconnect = false;
      toast("已重新连接", { kind: "success" });
    }
    startHeartbeat();
  });

  ws.addEventListener("message", (event) => onMessage(event.data));

  ws.addEventListener("close", () => {
    stopHeartbeat();
    if (state.closedByUs || state.fatal) return;
    state.attempts += 1;
    state.hadDisconnect = true;
    const delay = Math.min(1000 * 2 ** (state.attempts - 1), 10000);
    setConnection("offline", `连接已断开，${Math.round(delay / 1000)} 秒后重连…`);
    els.start.disabled = true;
    state.retryTimer = window.setTimeout(connect, delay);
  });

  ws.addEventListener("error", () => {
    /* close 事件会跟进处理 */
  });
}

function startHeartbeat() {
  stopHeartbeat();
  state.heartbeat = window.setInterval(() => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "ping" }));
    }
  }, 25000);
}

function stopHeartbeat() {
  if (state.heartbeat) {
    window.clearInterval(state.heartbeat);
    state.heartbeat = null;
  }
}

function send(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    setConnection("offline", "连接已断开，正在重连…");
    return false;
  }
  state.ws.send(JSON.stringify(payload));
  return true;
}

// ---------- 交互 ----------
els.copy.addEventListener("click", async () => {
  const link = `${location.origin}/room.html?id=${ROOM_ID}`;
  const ok = await copyText(link);
  if (!ok) {
    toast(`复制失败，可以手动复制链接：${link}`, { kind: "error", duration: 6000 });
    return;
  }
  toast("邀请链接已复制，发给朋友就能加入", { kind: "success" });
  setButtonLabel(els.copy, "已复制 ✓");
  window.clearTimeout(copyTimer);
  copyTimer = window.setTimeout(() => {
    setButtonLabel(els.copy, "复制邀请链接");
  }, 1800);
});

els.leave.addEventListener("click", () => {
  state.closedByUs = true;
  setLoading(els.leave, true);
  send({ type: "leave" });
  const slug = state.room?.game_slug;
  window.setTimeout(() => {
    location.href = slug ? `/game.html?slug=${encodeURIComponent(slug)}` : "/";
  }, 200);
});

els.start.addEventListener("click", () => {
  els.startHint.textContent = "";
  setLoading(els.start, true);
  if (!send({ type: "start" })) setLoading(els.start, false);
});

els.chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = els.chatInput.value.trim();
  if (!text) return;
  if (!send({ type: "chat", text })) return;
  els.chatInput.value = "";
});

els.reconnect.addEventListener("click", () => {
  clearTimeout(state.retryTimer);
  setLoading(els.reconnect, true);
  if (state.ws) {
    state.closedByUs = true;
    state.ws.close();
    state.closedByUs = false;
  }
  state.attempts = 0;
  connect();
  window.setTimeout(() => setLoading(els.reconnect, false), 3000);
});

els.playAgain.addEventListener("click", () => {
  els.gameResult.classList.add("hidden");
  setLoading(els.playAgain, true);
  if (!send({ type: "start" })) setLoading(els.playAgain, false);
});

els.backRoom.addEventListener("click", () => backToRoom());
els.exitGame.addEventListener("click", () => backToRoom());

window.addEventListener("beforeunload", () => {
  state.closedByUs = true;
  if (state.ws) state.ws.close();
});

async function boot() {
  if (!ROOM_ID) {
    fatal("缺少房间号", "请从游戏详情页或邀请链接进入房间。");
    return;
  }
  const user = await initTopbar();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    location.href = `/login.html?next=${next}`;
    return;
  }
  state.me = getUser();
  els.code.textContent = ROOM_ID;
  connect();

  // 15 秒还没收到 welcome：说明连接没有建立，给出明确的失败交代（后台仍在自动重连）
  window.setTimeout(() => {
    if (state.room || state.fatal) return;
    els.loading?.classList.add("hidden");
    els.errorTitle.textContent = "连接超时";
    els.errorText.textContent = "暂时连不上这个房间，可能是网络不稳定。可以返回大厅重新进入，页面也会继续尝试重连。";
    els.error.classList.remove("hidden");
  }, 15000);
}

boot();

