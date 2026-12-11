/**
 * 游戏详情页：按 ?slug= 读取游戏元信息，并展示/创建联机房间。
 */

import { apiGet, apiSend, setText } from "./api.js";
import { getUser, initTopbar } from "./auth.js";
import { setLoading, setStaggerIndex, toast } from "./ui.js";
import "./fx.js";

const STATUS_TEXT = {
  available: "可进入",
  developing: "开发中",
  disabled: "已停用",
};

const ROOM_STATUS_TEXT = { waiting: "等待中", playing: "游戏中", finished: "已结束" };

const els = {
  detail: document.querySelector("#detail"),
  loading: document.querySelector("#detail-loading"),
  error: document.querySelector("#detail-error"),
  cover: document.querySelector("#detail-cover"),
  name: document.querySelector("#detail-name"),
  type: document.querySelector("#detail-type"),
  summary: document.querySelector("#detail-summary"),
  players: document.querySelector("#detail-players"),
  version: document.querySelector("#detail-version"),
  status: document.querySelector("#detail-status"),
  tags: document.querySelector("#detail-tags"),
  playHint: document.querySelector("#play-hint"),
  roomList: document.querySelector("#room-list"),
  roomCount: document.querySelector("#room-count"),
  roomEmpty: document.querySelector("#room-list-empty"),
  createBtn: document.querySelector("#create-room-btn"),
  createHint: document.querySelector("#create-hint"),
};

let currentGame = null;
let roomTimer = null;
let roomKey = "";
const seenRooms = new Set();

function playersLabel(game) {
  return game.min_players === game.max_players
    ? `${game.max_players} 人`
    : `${game.min_players}–${game.max_players} 人`;
}

function render(game) {
  currentGame = game;
  els.loading.classList.add("hidden");
  els.detail.classList.remove("hidden");

  els.cover.src = game.cover || "/assets/img/cover-placeholder.svg";
  els.cover.alt = `${game.name} 封面`;
  setText(els.name, game.name);
  setText(els.type, game.type);
  setText(els.summary, game.summary || "暂无简介");
  setText(els.players, playersLabel(game));
  setText(els.version, game.version);
  setText(els.status, STATUS_TEXT[game.status] ?? game.status);
  document.title = `${game.name} · 多人游戏平台`;

  els.tags.replaceChildren();
  for (const tag of game.tags ?? []) {
    const span = document.createElement("span");
    span.className = "badge";
    span.textContent = tag;
    els.tags.append(span);
  }

  if (game.status === "available") {
    setText(els.playHint, "创建房间，或加入左侧列表里的房间。");
  } else {
    setText(els.playHint, "游戏逻辑仍在开发中，暂时只能创建房间测试联机。");
  }

  setText(els.createHint, `单房间最多 ${game.max_players} 人`);
  window.dispatchEvent(new Event("fx:refresh"));
  loadRooms();
  roomTimer = window.setInterval(loadRooms, 5000);
}

function roomRow(room, index, isNew) {
  const row = document.createElement("div");
  row.className = `room-row${isNew ? " is-new" : ""}`;
  setStaggerIndex(row, index);

  const main = document.createElement("div");
  main.className = "room-row-main";

  const code = document.createElement("span");
  code.className = "room-code-small";
  code.textContent = room.id;

  const host = document.createElement("span");
  host.className = "room-row-meta";
  host.textContent = `房主 ${room.host_nickname}`;

  const count = document.createElement("span");
  count.className = "room-row-meta";
  count.textContent = `${room.player_count}/${room.max_players} 人`;

  const status = document.createElement("span");
  status.className = "status-pill status-pill-sm";
  status.dataset.status = room.status;
  status.textContent = ROOM_STATUS_TEXT[room.status] ?? room.status;

  main.append(code, host, count, status);

  const join = document.createElement("a");
  join.className = "btn btn-sm btn-primary";
  join.textContent = "加入";
  join.href = `/room.html?id=${encodeURIComponent(room.id)}`;
  join.addEventListener("click", (event) => {
    if (!getUser()) {
      event.preventDefault();
      const next = encodeURIComponent(`/room.html?id=${room.id}`);
      location.href = `/login.html?next=${next}`;
    }
  });

  row.append(main, join);
  return row;
}

function renderRooms(rooms) {
  const list = els.roomList;
  const empty = rooms.length === 0;

  list.classList.toggle("hidden", empty);
  els.roomEmpty.classList.toggle("hidden", !empty);
  setText(els.roomCount, rooms.length ? `${rooms.length} 个房间` : "");

  // 内容没变就不重建，避免每 5 秒刷新打断 hover / 键盘焦点
  const key = rooms
    .map((room) => `${room.id}:${room.player_count}:${room.status}:${room.host_nickname}`)
    .join("|");
  if (key === roomKey) return;
  roomKey = key;

  list.replaceChildren();
  rooms.forEach((room, index) => {
    const isNew = !seenRooms.has(room.id);
    seenRooms.add(room.id);
    list.append(roomRow(room, index, isNew));
  });
}

async function loadRooms() {
  if (!currentGame) return;
  try {
    const rooms = await apiGet(`/api/rooms?game=${encodeURIComponent(currentGame.slug)}`);
    renderRooms(rooms);
  } catch (err) {
    console.error("[detail] 房间列表加载失败", err);
  }
}

els.createBtn.addEventListener("click", async () => {
  if (!currentGame) return;
  if (!getUser()) {
    const next = encodeURIComponent(`/game.html?slug=${currentGame.slug}`);
    location.href = `/login.html?next=${next}`;
    return;
  }

  setLoading(els.createBtn, true);
  try {
    const data = await apiSend("/api/rooms", { body: { game_slug: currentGame.slug } });
    location.href = `/room.html?id=${encodeURIComponent(data.id)}`;
  } catch (err) {
    // 已经在别的房间里：直接带过去
    try {
      const mine = await apiGet("/api/rooms/mine");
      if (mine.room) {
        toast("你已经在房间里，正在进入…", { kind: "info", duration: 1600 });
        location.href = `/room.html?id=${encodeURIComponent(mine.room.id)}`;
        return;
      }
    } catch {
      /* 忽略 */
    }
    setText(els.createHint, err.message);
    toast(err.message, { kind: "error" });
    setLoading(els.createBtn, false);
  }
});

async function load() {
  const slug = new URLSearchParams(location.search).get("slug");
  if (!slug) {
    els.loading.classList.add("hidden");
    els.error.classList.remove("hidden");
    setText(els.error.querySelector(".state-text"), "缺少游戏参数，请从大厅进入。");
    return;
  }
  try {
    render(await apiGet(`/api/games/${encodeURIComponent(slug)}`));
  } catch (err) {
    console.error("[detail] 加载失败", err);
    els.loading.classList.add("hidden");
    els.error.classList.remove("hidden");
  }
}

window.addEventListener("beforeunload", () => {
  if (roomTimer) window.clearInterval(roomTimer);
});

load();
initTopbar();

