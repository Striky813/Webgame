/**
 * 房间页：WebSocket 实时同步 + 断线重连 + 游戏模块挂载。
 *
 * 游戏模块约定（与文档一致）：
 *   import(`/games/<slug>/game.js`) 后调用
 *   mount(container, context) / onMessage(message) / unmount()
 * 平台只负责加载、消息转发与结果展示，游戏规则由服务端插件负责。
 */

import { createAvatar, initTopbar, getUser } from "./auth.js";

const params = new URLSearchParams(location.search);
const ROOM_ID = (params.get("id") || params.get("room") || "").trim().toUpperCase();

const els = {
  view: document.querySelector("#room-view"),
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
};

const STATUS_TEXT = { waiting: "等待中", playing: "游戏中", finished: "已结束" };

function fatal(title, text) {
  state.fatal = true;
  els.view.classList.add("hidden");
  els.error.classList.remove("hidden");
  els.errorTitle.textContent = title;
  els.errorText.textContent = text;
  if (state.ws) {
    state.closedByUs = true;
    state.ws.close();
  }
}

function setConnection(kind, text) {
  const label = { online: "已连接", connecting: "连接中…", offline: "已断开" }[kind] || "";
  els.connState.textContent = text || label;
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

function renderChat(message) {
  const mine = state.me && message.user_id === state.me.id;
  const wrap = document.createElement("div");
  wrap.className = `chat-line${mine ? " is-mine" : ""}`;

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

function renderPlayers() {
  if (!state.room) return;
  const players = state.room.players || [];
  els.players.replaceChildren();

  for (const player of players) {
    const item = document.createElement("li");
    item.className = "player-item";

    const info = document.createElement("div");
    info.className = "player-info";

    const name = document.createElement("span");
    name.className = "player-name";
    name.textContent = player.nickname;
    info.append(name);

    if (player.is_host) {
      const tag = document.createElement("span");
      tag.className = "badge badge-host";
      tag.textContent = "房主";
      info.append(tag);
    }
    if (state.me && player.user_id === state.me.id) {
      const tag = document.createElement("span");
      tag.className = "badge";
      tag.textContent = "你";
      info.append(tag);
    }
    if (!player.connected) {
      const tag = document.createElement("span");
      tag.className = "badge badge-offline";
      tag.textContent = "重连中";
      info.append(tag);
    }

    item.append(createAvatar(player.avatar, player.nickname, "md"), info);
    els.players.append(item);
  }

  els.playerCount.textContent = `${players.length}/${state.room.max_players}`;
  els.status.textContent = STATUS_TEXT[state.room.status] || state.room.status;
  els.status.dataset.status = state.room.status;

  const isHost = Boolean(state.me && players.some((p) => p.user_id === state.me.id && p.is_host));
  els.start.classList.toggle("hidden", !isHost);
  els.start.disabled = !isHost || state.room.status === "playing";
  if (!isHost) {
    els.startHint.textContent = state.room.status === "finished" ? "等待房主再来一局" : "等待房主开始游戏";
  } else if (state.room.status === "finished") {
    els.startHint.textContent = "本局已结束，可以再来一局";
  } else if (state.room.status === "waiting" && players.length < Math.max(2, state.room.min_players)) {
    els.startHint.textContent = `至少需要 ${Math.max(2, state.room.min_players)} 人`;
  } else {
    els.startHint.textContent = "";
  }
}

function applyRoom(room) {
  state.room = room;
  els.view.classList.remove("hidden");
  els.title.textContent = room.game_name;
  els.code.textContent = room.id;
  els.back.href = `/game.html?slug=${encodeURIComponent(room.game_slug)}`;
  document.title = `${room.id} · ${room.game_name}`;
  renderPlayers();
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
    els.gameStatus.textContent = "游戏中";
    els.gameStatus.dataset.status = "playing";

    if (!state.module || state.moduleSlug !== room.game_slug) {
      await unmountGame();
      try {
        const mod = await import(`/games/${room.game_slug}/game.js`);
        state.module = mod;
        state.moduleSlug = room.game_slug;
        await mod.mount(els.gameContainer, {
          send: (data) => send({ type: "game", data }),
          user: state.me,
          room,
        });
      } catch (err) {
        console.error("[game] 模块加载失败", err);
        els.gameHint.textContent = "游戏模块加载失败，请刷新重试";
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

  for (const row of results) {
    const item = document.createElement("li");
    item.className = "result-item";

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
  }

  const isHost = Boolean(
    state.me && state.room && state.room.players.some((p) => p.user_id === state.me.id && p.is_host),
  );
  els.playAgain.hidden = !isHost;
  els.gameStatus.textContent = "已结束";
  els.gameStatus.dataset.status = "finished";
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
      for (const chat of msg.chat || []) renderChat(chat);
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
      showResults(msg.results || [], msg.reason);
      break;

    case "game_event":
      // 游戏自定义事件（例如 3D 竞技场的延迟探测回包）
      if (state.module) state.module.onMessage(msg);
      break;

    case "pong":
      break;

    case "error":
      if (msg.code === "unauthorized") {
        fatal("需要登录", "登录状态已失效，请重新登录。");
      } else if (msg.code === "not_found") {
        fatal("房间不存在", "房间可能已解散，返回大厅重新创建。");
      } else if (msg.code === "room_full") {
        fatal("房间已满", "换一个房间试试吧。");
      } else {
        els.startHint.textContent = msg.message;
      }
      break;

    case "room_closed":
      state.closedByUs = true;
      setConnection("offline", "房间已解散");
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
    startHeartbeat();
  });

  ws.addEventListener("message", (event) => onMessage(event.data));

  ws.addEventListener("close", () => {
    stopHeartbeat();
    if (state.closedByUs || state.fatal) return;
    state.attempts += 1;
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
  try {
    await navigator.clipboard.writeText(link);
    els.copy.textContent = "已复制";
  } catch {
    window.prompt("复制这个链接发给朋友：", link);
  }
  window.setTimeout(() => (els.copy.textContent = "复制邀请链接"), 1600);
});

els.leave.addEventListener("click", () => {
  state.closedByUs = true;
  send({ type: "leave" });
  const slug = state.room?.game_slug;
  window.setTimeout(() => {
    location.href = slug ? `/game.html?slug=${encodeURIComponent(slug)}` : "/";
  }, 200);
});

els.start.addEventListener("click", () => {
  els.startHint.textContent = "";
  send({ type: "start" });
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
  if (state.ws) {
    state.closedByUs = true;
    state.ws.close();
    state.closedByUs = false;
  }
  state.attempts = 0;
  connect();
});

els.playAgain.addEventListener("click", () => {
  els.gameResult.classList.add("hidden");
  send({ type: "start" });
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
}

boot();
