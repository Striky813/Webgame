/**
 * 光球竞技场 · 前端 3D 模块（Three.js）
 * 生命周期：mount(container, context) / onMessage(message) / unmount()
 *
 * 服务器 20Hz 广播位置，客户端每帧插值渲染；HUD 显示与服务器的往返延迟，
 * 方便直观看到「网络延迟 + 同步延迟」的实际效果。
 */

import * as THREE from "/vendor/three/three.module.js";
import { GLTFLoader } from "/vendor/three/GLTFLoader.js";

const MODEL_URL = "/games/orb_arena/assets/models/player.glb";
const ARENA = 16;

let root = null;
let renderer = null;
let scene = null;
let camera = null;
let clock = null;
let container = null;
let context = null;
let mounted = false;
let template = null;
let loadingModel = null;
let rafId = null;
let resizeObserver = null;
let pingTimer = null;
let state = null;
let tickMs = 50;
let myId = null;

const players = new Map();
const keys = new Set();

const hud = { latency: null, distance: null, timer: null, count: null };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---------------- 场景 ----------------
function buildScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070c14);
  scene.fog = new THREE.Fog(0x070c14, 30, 70);

  camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
  camera.position.set(0, 9, 14);
  camera.lookAt(0, 1, 0);

  const hemi = new THREE.HemisphereLight(0x9fc0ff, 0x0a1020, 1.5);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(10, 18, 8);
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA * 2, ARENA * 2),
    new THREE.MeshStandardMaterial({ color: 0x101a2b, roughness: 0.95, metalness: 0.05 }),
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const grid = new THREE.GridHelper(ARENA * 2, 32, 0x2b3f63, 0x1a2740);
  grid.position.y = 0.02;
  grid.material.opacity = 0.7;
  grid.material.transparent = true;
  scene.add(grid);

  // 场地边界
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: 0x1b2b45,
    emissive: 0x1b3f6b,
    emissiveIntensity: 0.8,
    roughness: 0.6,
  });
  const wallHeight = 1.1;
  const wallThickness = 0.35;
  for (const [x, z, w, d] of [
    [0, -ARENA, ARENA * 2, wallThickness],
    [0, ARENA, ARENA * 2, wallThickness],
    [-ARENA, 0, wallThickness, ARENA * 2],
    [ARENA, 0, wallThickness, ARENA * 2],
  ]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, wallHeight, d), wallMaterial);
    wall.position.set(x, wallHeight / 2, z);
    scene.add(wall);
  }

  // 中心地标
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 1.45, 48),
    new THREE.MeshBasicMaterial({ color: 0x3f6fb8, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  scene.add(ring);

  // 四个角的柱子，方便判断方向
  const pillarMaterial = new THREE.MeshStandardMaterial({
    color: 0x24395c,
    emissive: 0x1d3a63,
    emissiveIntensity: 0.6,
    roughness: 0.5,
  });
  for (const [x, z] of [
    [-ARENA + 2, -ARENA + 2],
    [ARENA - 2, -ARENA + 2],
    [-ARENA + 2, ARENA - 2],
    [ARENA - 2, ARENA - 2],
  ]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 2.4, 8), pillarMaterial);
    pillar.position.set(x, 1.2, z);
    scene.add(pillar);
  }
}

function buildFallbackModel() {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.34, 0.6, 4, 8),
    new THREE.MeshStandardMaterial({ color: 0x6c8cff, roughness: 0.7 }),
  );
  body.position.y = 1.05;
  body.name = "Body";
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0xe8eef8, roughness: 0.6 }),
  );
  head.position.y = 1.72;
  head.name = "Head";
  group.add(head);

  for (const [name, x, y, z, w, h] of [
    ["ArmL", 0.46, 1.1, 0, 0.16, 0.62],
    ["ArmR", -0.46, 1.1, 0, 0.16, 0.62],
    ["LegL", 0.18, 0.35, 0, 0.2, 0.72],
    ["LegR", -0.18, 0.35, 0, 0.2, 0.72],
  ]) {
    const limb = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, w),
      new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.8 }),
    );
    limb.position.set(x, y, z);
    limb.name = name;
    group.add(limb);
  }
  return group;
}

function tintModel(group, color) {
  group.traverse((object) => {
    if (!object.isMesh) return;
    object.material = object.material.clone();
    object.material.roughness = 0.7;
    if (object.name.startsWith("Body")) {
      object.material.color.set(color);
      object.material.emissive = new THREE.Color(color);
      object.material.emissiveIntensity = 0.18;
    }
  });
}

function makeLabel(text, color) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, 256, 64);
  ctx.font = "bold 30px 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(7, 12, 20, 0.7)";
  ctx.fillRect(28, 10, 200, 44);
  ctx.fillStyle = color || "#e8eef8";
  ctx.fillText(text.slice(0, 8), 128, 33);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(2.4, 0.6, 1);
  sprite.position.y = 2.45;
  sprite.renderOrder = 20;
  return sprite;
}

function createPlayerVisual(player, own) {
  const group = template ? template.clone(true) : buildFallbackModel();
  tintModel(group, player.color);

  // 地面投影，让模型更有立体感
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.55, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  group.add(shadow);

  if (own) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.72, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    group.add(ring);
  }

  group.add(makeLabel(player.nickname, player.color));
  scene.add(group);

  return {
    group,
    parts: {
      legL: group.getObjectByName("LegL"),
      legR: group.getObjectByName("LegR"),
      armL: group.getObjectByName("ArmL"),
      armR: group.getObjectByName("ArmR"),
    },
    prev: new THREE.Vector3(player.x, 0, player.z),
    current: new THREE.Vector3(player.x, 0, player.z),
    prevYaw: player.yaw,
    yaw: player.yaw,
    moving: false,
    t0: performance.now(),
    phase: 0,
    color: player.color,
    nickname: player.nickname,
  };
}

function removeMissingPlayers(aliveIds) {
  for (const [id, entry] of players) {
    if (aliveIds.has(id)) continue;
    scene.remove(entry.group);
    // 几何体是被克隆共享的，这里只释放材质与贴图，避免影响其他玩家
    entry.group.traverse((object) => {
      if (object.isMesh || object.isSprite) {
        if (Array.isArray(object.material)) object.material.forEach((m) => m.dispose?.());
        else object.material?.dispose?.();
        if (object.isSprite && object.material?.map) object.material.map.dispose();
      }
    });
    players.delete(id);
  }
}

function syncPlayers(list) {
  const aliveIds = new Set();
  for (const player of list) {
    aliveIds.add(player.user_id);
    let entry = players.get(player.user_id);
    if (!entry) {
      entry = createPlayerVisual(player, player.user_id === myId);
      players.set(player.user_id, entry);
    }
    entry.prev.copy(entry.current);
    entry.current.set(player.x, 0, player.z);
    entry.prevYaw = entry.yaw;
    entry.yaw = player.yaw;
    entry.moving = Boolean(player.moving);
    entry.t0 = performance.now();
  }
  removeMissingPlayers(aliveIds);
}

// ---------------- 输入 ----------------
function normalizeKey(key) {
  switch (key) {
    case "w":
    case "W":
    case "ArrowUp":
      return "w";
    case "s":
    case "S":
    case "ArrowDown":
      return "s";
    case "a":
    case "A":
    case "ArrowLeft":
      return "a";
    case "d":
    case "D":
    case "ArrowRight":
      return "d";
    default:
      return null;
  }
}

function currentInput() {
  const x = (keys.has("d") ? 1 : 0) - (keys.has("a") ? 1 : 0);
  const z = (keys.has("s") ? 1 : 0) - (keys.has("w") ? 1 : 0);
  return { x, z };
}

let lastSent = { x: 0, z: 0 };

function sendInput(force = false) {
  const input = currentInput();
  if (!force && input.x === lastSent.x && input.z === lastSent.z) return;
  lastSent = input;
  context?.send({ type: "move", x: input.x, z: input.z });
}

function onKeyDown(event) {
  const key = normalizeKey(event.key);
  if (!key) return;
  event.preventDefault();
  keys.add(key);
  sendInput();
}

function onKeyUp(event) {
  const key = normalizeKey(event.key);
  if (!key) return;
  keys.delete(key);
  sendInput();
}

function onBlur() {
  keys.clear();
  sendInput(true);
}

// ---------------- 触屏摇杆 ----------------
let stickPointer = null;

function setupJoystick() {
  if (!window.matchMedia || !window.matchMedia("(pointer: coarse)").matches) return null;
  const stick = el("div", "game3d-stick");
  const knob = el("div", "game3d-stick-knob");
  stick.append(knob);
  root.append(stick);

  const apply = (event) => {
    const rect = stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = (event.clientX - cx) / (rect.width / 2);
    let dy = (event.clientY - cy) / (rect.height / 2);
    const length = Math.hypot(dx, dy);
    if (length > 1) {
      dx /= length;
      dy /= length;
    }
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    dx = clamp(dx);
    dy = clamp(dy);
    knob.style.transform = `translate(calc(-50% + ${dx * 34}px), calc(-50% + ${dy * 34}px))`;
    if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) {
      sendInputValue(dx, dy);
    } else {
      sendInputValue(0, 0);
    }
  };

  stick.addEventListener("pointerdown", (event) => {
    stickPointer = event.pointerId;
    stick.setPointerCapture(event.pointerId);
    apply(event);
  });
  stick.addEventListener("pointermove", (event) => {
    if (stickPointer !== event.pointerId) return;
    apply(event);
  });
  const release = (event) => {
    if (stickPointer !== event.pointerId) return;
    stickPointer = null;
    knob.style.transform = "translate(-50%, -50%)";
    sendInputValue(0, 0);
  };
  stick.addEventListener("pointerup", release);
  stick.addEventListener("pointercancel", release);

  return stick;
}

function sendInputValue(x, z) {
  if (x === lastSent.x && z === lastSent.z) return;
  lastSent = { x, z };
  context?.send({ type: "move", x, z });
}

// ---------------- 渲染 ----------------
function lerpAngle(a, b, t) {
  let delta = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

function animate() {
  if (!mounted) return;
  rafId = window.requestAnimationFrame(animate);
  if (!scene || !renderer) return;

  const now = performance.now();
  const progress = state?.over ? 1 : Math.min(1, Math.max(0, (now - (state?.receivedAt || now)) / tickMs));
  const dt = Math.min(0.05, clock.getDelta());

  for (const [id, entry] of players) {
    const px = entry.prev.x + (entry.current.x - entry.prev.x) * progress;
    const pz = entry.prev.z + (entry.current.z - entry.prev.z) * progress;
    entry.group.position.set(px, 0, pz);
    entry.group.rotation.y = lerpAngle(entry.prevYaw, entry.yaw, progress);

    const wanted = entry.moving && !state?.over ? 1 : 0;
    entry.phase += dt * 10 * wanted;
    const swing = Math.sin(entry.phase) * 0.55 * wanted;
    if (entry.parts.legL) entry.parts.legL.rotation.x = swing;
    if (entry.parts.legR) entry.parts.legR.rotation.x = -swing;
    if (entry.parts.armL) entry.parts.armL.rotation.x = -swing * 0.8;
    if (entry.parts.armR) entry.parts.armR.rotation.x = swing * 0.8;

    if (id === myId) {
      camera.position.lerp(new THREE.Vector3(px, 7.4, pz + 10.5), 0.14);
      camera.lookAt(px, 1.1, pz);
    }
  }

  renderer.render(scene, camera);
}

// ---------------- HUD ----------------
function updateHud() {
  if (!state) return;
  const me = state.players.find((p) => p.user_id === myId);
  if (hud.distance) hud.distance.textContent = `${me ? Math.round(me.distance) : 0} 米`;
  if (hud.timer) hud.timer.textContent = state.over ? "本局结束" : `剩余 ${state.remaining}s`;
  if (hud.count) hud.count.textContent = `${state.players.length} 人`;
}

function setLatency(ms) {
  if (!hud.latency) return;
  hud.latency.textContent = `${ms} ms`;
  hud.latency.dataset.level = ms < 80 ? "good" : ms < 160 ? "ok" : "bad";
}

// ---------------- 生命周期 ----------------
export function mount(target, ctx) {
  container = target;
  context = ctx;
  mounted = true;
  myId = ctx.user?.id ?? null;
  lastSent = { x: 0, z: 0 };
  keys.clear();
  state = null;
  players.clear();

  root = el("div", "game3d");
  const bar = el("div", "game3d-hud");
  const chip = (label) => {
    const wrap = el("span", "game3d-chip");
    wrap.append(el("span", "game3d-chip-label", label));
    const value = el("b", "game3d-chip-value", "—");
    wrap.append(value);
    bar.append(wrap);
    return value;
  };
  hud.count = chip("玩家");
  hud.distance = chip("距离");
  hud.timer = chip("时间");
  hud.latency = chip("延迟");
  hud.latency.dataset.level = "good";
  const hint = el("span", "game3d-hint", "WASD / 方向键移动");
  bar.append(hint);
  root.append(bar);

  container.append(root);

  const width = root.clientWidth || 800;
  const height = root.clientHeight || 480;

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = "game3d-canvas";
  root.append(renderer.domElement);

  buildScene();
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  clock = new THREE.Clock();
  setupJoystick();

  window.addEventListener("keydown", onKeyDown, { passive: false });
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      if (!renderer || !root) return;
      const w = Math.max(200, root.clientWidth);
      const h = Math.max(200, root.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    resizeObserver.observe(root);
  }

  // 模型加载（失败则用内置几何体兜底，不影响开玩）
  loadingModel = new GLTFLoader().load(
    MODEL_URL,
    (gltf) => {
      template = gltf.scene;
      template.traverse((object) => {
        if (object.isMesh) object.material.roughness = 0.7;
      });
      if (state) {
        // 模型比兜底几何体好看，加载完成后重建一次玩家模型
        removeMissingPlayers(new Set());
        syncPlayers(state.players);
      }
    },
    undefined,
    (error) => {
      console.warn("[orb_arena] 模型加载失败，使用内置几何体", error);
      template = null;
    },
  );

  // 延迟探测
  pingTimer = window.setInterval(() => {
    context?.send({ type: "ping", t: Date.now() });
  }, 2000);

  rafId = window.requestAnimationFrame(animate);
}

export function onMessage(message) {
  if (!mounted) return;
  if (message.type === "game_state" && message.state) {
    state = message.state;
    state.receivedAt = performance.now();
    tickMs = Number(state.tick_ms) > 0 ? Number(state.tick_ms) : 50;
    syncPlayers(state.players);
    updateHud();
    return;
  }
  if (message.type === "game_over") {
    if (state) state.over = true;
    updateHud();
    return;
  }
  if (message.type === "game_event" && message.event === "pong") {
    const latency = Math.max(1, Date.now() - Number(message.t || Date.now()));
    setLatency(latency);
  }
}

export function unmount() {
  mounted = false;
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (pingTimer !== null) {
    window.clearInterval(pingTimer);
    pingTimer = null;
  }
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  window.removeEventListener("blur", onBlur);

  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (loadingModel && typeof loadingModel.abort === "function") {
    try {
      loadingModel.abort();
    } catch {
      /* 忽略 */
    }
  }

  for (const entry of players.values()) {
    scene?.remove(entry.group);
    entry.group.traverse((object) => {
      if (object.isMesh || object.isSprite) {
        if (Array.isArray(object.material)) object.material.forEach((m) => m.dispose?.());
        else object.material?.dispose?.();
        if (object.isSprite && object.material?.map) object.material.map.dispose();
      }
    });
  }
  players.clear();

  if (scene) {
    scene.traverse((object) => {
      if (object.isMesh) {
        object.geometry?.dispose?.();
        if (Array.isArray(object.material)) object.material.forEach((m) => m.dispose?.());
        else object.material?.dispose?.();
      }
    });
  }

  if (renderer) {
    renderer.dispose();
    renderer.domElement.remove();
    renderer = null;
  }
  template = null;
  scene = null;
  camera = null;
  clock = null;
  root?.remove();
  root = null;
  container = null;
  context = null;
  state = null;
  loadingModel = null;
}
