/**
 * 贪吃蛇大作战 · 前端游戏模块
 * 生命周期接口：mount(container, context) / onMessage(message) / unmount()
 *
 * 渲染策略：
 * - 服务器状态是唯一权威，客户端只做「一格的预测插值」，让 110ms 一格的移动看起来是连续的
 * - 每帧用 requestAnimationFrame 重绘，收到新状态时重置动画进度
 * - 输入只发送方向，不做本地位移，避免与服务器判定不一致
 */

let root = null;
let canvas = null;
let ctx2d = null;
let hud = null;
let timerEl = null;
let state = null;
let context = null;
let resizeObserver = null;
let lastSentDir = null;
let touchStart = null;
let mounted = false;
let rafId = null;
let receivedAt = 0;
let tickMs = 110;
let lastCell = 0;
let lastW = 0;
let lastH = 0;

const DIRS = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  s: "down",
  a: "left",
  d: "right",
  W: "up",
  S: "down",
  A: "left",
  D: "right",
};

const DIR_VECTORS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sendDir(dir) {
  if (!context || !state || state.over) return;
  if (lastSentDir && OPPOSITE[lastSentDir] === dir) return;
  if (lastSentDir === dir) return;
  lastSentDir = dir;
  context.send({ type: "dir", dir });
}

function onKeyDown(event) {
  const dir = DIRS[event.key];
  if (!dir) return;
  event.preventDefault();
  sendDir(dir);
}

function onTouchStart(event) {
  const touch = event.changedTouches[0];
  touchStart = { x: touch.clientX, y: touch.clientY };
}

function onTouchEnd(event) {
  if (!touchStart) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - touchStart.x;
  const dy = touch.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) < 18 && Math.abs(dy) < 18) return;
  if (Math.abs(dx) > Math.abs(dy)) sendDir(dx > 0 ? "right" : "left");
  else sendDir(dy > 0 ? "down" : "up");
}

function roundRect(context2d, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  context2d.beginPath();
  context2d.moveTo(x + radius, y);
  context2d.arcTo(x + w, y, x + w, y + h, radius);
  context2d.arcTo(x + w, y + h, x, y + h, radius);
  context2d.arcTo(x, y + h, x, y, radius);
  context2d.arcTo(x, y, x + w, y, radius);
  context2d.closePath();
}

function layout() {
  if (!state || !canvas) return { cell: 0, width: 0, height: 0 };
  const available = Math.max(280, root.clientWidth);
  const maxHeight = Math.min(window.innerHeight * 0.62, 620);
  const cell = Math.max(8, Math.floor(Math.min(available / state.w, maxHeight / state.h)));
  return { cell, width: cell * state.w, height: cell * state.h };
}

function resizeCanvas() {
  if (!state || !canvas) return;
  const { cell, width, height } = layout();
  // 尺寸没变就不重建画布，避免高频重分配
  if (cell === lastCell && state.w === lastW && state.h === lastH) return;
  lastCell = cell;
  lastW = state.w;
  lastH = state.h;
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  canvas.dataset.cell = String(cell);
}

/**
 * 把「当前状态」移动到「下一格」做插值。
 * 如果预测会撞墙就不预测，避免蛇头穿墙的视觉错误。
 */
function segmentsAt(piece, progress) {
  const segments = piece.segments;
  if (!piece.alive || !segments.length) return [];

  const vector = DIR_VECTORS[piece.dir];
  if (!vector || progress <= 0) return segments;

  const [hx, hy] = segments[0];
  const nx = hx + vector[0];
  const ny = hy + vector[1];
  if (nx < 0 || nx >= state.w || ny < 0 || ny >= state.h) return segments;

  return segments.map((segment, index) => {
    const [x, y] = segment;
    const [px, py] = index === 0 ? [nx, ny] : segments[index - 1];
    return [x + (px - x) * progress, y + (py - y) * progress];
  });
}

function draw() {
  if (!state || !ctx2d) return;

  const cell = Number(canvas.dataset.cell || 16);
  const width = state.w * cell;
  const height = state.h * cell;
  const elapsed = performance.now() - receivedAt;
  const progress = state.over ? 0 : Math.min(1, Math.max(0, elapsed / tickMs));

  ctx2d.fillStyle = "#0a1018";
  ctx2d.fillRect(0, 0, width, height);

  // 网格
  ctx2d.strokeStyle = "rgba(110, 150, 220, 0.06)";
  ctx2d.lineWidth = 1;
  ctx2d.beginPath();
  for (let x = 1; x < state.w; x += 1) {
    ctx2d.moveTo(x * cell, 0);
    ctx2d.lineTo(x * cell, height);
  }
  for (let y = 1; y < state.h; y += 1) {
    ctx2d.moveTo(0, y * cell);
    ctx2d.lineTo(width, y * cell);
  }
  ctx2d.stroke();

  // 光点：轻微呼吸效果
  const pulse = 0.85 + 0.15 * Math.sin(performance.now() / 320);
  for (const [fx, fy] of state.food || []) {
    ctx2d.save();
    ctx2d.shadowColor = "#ffd166";
    ctx2d.shadowBlur = cell * 0.9;
    ctx2d.fillStyle = "#ffd166";
    ctx2d.beginPath();
    ctx2d.arc((fx + 0.5) * cell, (fy + 0.5) * cell, Math.max(2.2, cell * 0.26) * pulse, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
  }

  // 蛇（插值渲染）
  for (const player of state.players || []) {
    if (!player.alive) continue;
    const segments = segmentsAt(player, progress);
    if (!segments.length) continue;

    const mine = context?.user && player.user_id === context.user.id;
    ctx2d.save();
    ctx2d.shadowColor = player.color;
    ctx2d.shadowBlur = mine ? cell * 0.8 : cell * 0.45;
    ctx2d.fillStyle = player.color;

    const inset = Math.max(0.8, cell * 0.08);
    segments.forEach(([sx, sy], index) => {
      roundRect(
        ctx2d,
        sx * cell + inset,
        sy * cell + inset,
        cell - inset * 2,
        cell - inset * 2,
        cell * 0.28,
      );
      ctx2d.fill();
      if (index === 0) {
        ctx2d.save();
        ctx2d.shadowBlur = 0;
        ctx2d.fillStyle = "rgba(255,255,255,0.85)";
        ctx2d.beginPath();
        ctx2d.arc((sx + 0.5) * cell, (sy + 0.5) * cell, Math.max(1.6, cell * 0.14), 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();
      }
    });
    ctx2d.restore();
  }

  // 边框
  ctx2d.strokeStyle = "rgba(108, 140, 255, 0.25)";
  ctx2d.strokeRect(0.5, 0.5, width - 1, height - 1);
}

function loop() {
  if (!mounted) return;
  if (state) draw();
  rafId = window.requestAnimationFrame(loop);
}

function renderHud() {
  if (!hud || !state) return;
  hud.replaceChildren();

  const players = [...(state.players || [])].sort((a, b) => b.score - a.score);
  for (const player of players) {
    const chip = el("span", "hud-player");
    chip.style.setProperty("--player-color", player.color);

    chip.append(el("i", "hud-dot"));

    const name = el("span", "hud-name", player.nickname);
    if (context?.user && player.user_id === context.user.id) name.textContent += "（你）";
    chip.append(name);
    chip.append(el("b", "hud-score", String(player.score)));

    if (!player.alive) chip.classList.add("is-out");
    hud.append(chip);
  }

  if (timerEl) {
    timerEl.textContent = state.over ? "本局结束" : `剩余 ${state.remaining}s`;
    timerEl.dataset.state = state.over ? "over" : "running";
  }
}

function refreshLayout() {
  if (!state) return;
  resizeCanvas();
  renderHud();
}

export function mount(container, ctx) {
  context = ctx;
  mounted = true;
  lastSentDir = null;
  state = null;
  lastCell = 0;
  lastW = 0;
  lastH = 0;

  root = el("div", "game-wrap");
  hud = el("div", "game-hud");
  const top = el("div", "game-hud-top");
  timerEl = el("span", "game-timer", "准备开始…");
  top.append(hud, timerEl);

  canvas = el("canvas", "game-canvas");
  canvas.setAttribute("aria-label", "贪吃蛇棋盘");
  ctx2d = canvas.getContext("2d");

  root.append(top, canvas);
  container.append(root);

  window.addEventListener("keydown", onKeyDown, { passive: false });
  canvas.addEventListener("touchstart", onTouchStart, { passive: true });
  canvas.addEventListener("touchend", onTouchEnd, { passive: true });

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => refreshLayout());
    resizeObserver.observe(root);
  }

  rafId = window.requestAnimationFrame(loop);
}

export function onMessage(message) {
  if (!mounted) return;
  if (message.type === "game_state" && message.state) {
    state = message.state;
    tickMs = Number(state.tick_ms) > 0 ? Number(state.tick_ms) : 110;
    receivedAt = performance.now();
    refreshLayout();
    return;
  }
  if (message.type === "game_over") {
    if (state) {
      state.over = true;
      refreshLayout();
    }
  }
}

export function unmount() {
  mounted = false;
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  window.removeEventListener("keydown", onKeyDown);
  if (canvas) {
    canvas.removeEventListener("touchstart", onTouchStart);
    canvas.removeEventListener("touchend", onTouchEnd);
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (root) root.remove();
  root = null;
  canvas = null;
  ctx2d = null;
  hud = null;
  timerEl = null;
  state = null;
  context = null;
  lastSentDir = null;
  touchStart = null;
}
