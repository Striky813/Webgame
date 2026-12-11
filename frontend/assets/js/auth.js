/**
 * 认证与顶栏渲染。
 * 所有页面共用：加载当前用户 -> 渲染右上角登录/注册或用户入口。
 */

import { apiGet, apiSend } from "./api.js";

// 与服务端 PRESET_AVATARS 保持一致，用于渐变头像样式
export const AVATAR_KEYS = [
  "default",
  "aurora",
  "sunset",
  "forest",
  "ocean",
  "grape",
  "ember",
  "slate",
];

const state = { loaded: false, user: null, avatars: AVATAR_KEYS };

export function getUser() {
  return state.user;
}

export async function loadMe(force = false) {
  if (state.loaded && !force) return state;
  try {
    const data = await apiGet("/api/auth/me");
    state.loaded = true;
    state.user = data.user ?? null;
    if (Array.isArray(data.avatars) && data.avatars.length) state.avatars = data.avatars;
  } catch {
    state.loaded = true;
    state.user = null;
  }
  return state;
}

export async function logout() {
  try {
    await apiSend("/api/auth/logout", { method: "POST" });
  } catch {
    /* 退出失败也让前端回到游客态 */
  }
  state.loaded = true;
  state.user = null;
  renderTopbar();
  location.href = "/";
}

export function createAvatar(key, nickname, size = "md") {
  const safeKey = AVATAR_KEYS.includes(key) ? key : "default";
  const el = document.createElement("span");
  el.className = `avatar avatar-${size} avatar-${safeKey}`;
  el.textContent = (nickname || "?").trim().slice(0, 1).toUpperCase();
  el.setAttribute("aria-hidden", "true");
  return el;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderTopbar() {
  const slot = document.querySelector("[data-auth-slot]");
  if (!slot) return;
  slot.replaceChildren();

  const user = state.user;
  if (!user) {
    const login = el("a", "btn btn-ghost btn-sm", "登录");
    login.href = "/login.html";
    const register = el("a", "btn btn-primary btn-sm", "注册");
    register.href = "/register.html";
    slot.append(login, register);
    return;
  }

  const chip = el("a", "user-chip");
  chip.href = "/profile.html";
  chip.title = "我的资料";
  const avatar = createAvatar(user.avatar, user.nickname, "sm");
  const name = el("span", "user-chip-name", user.nickname);
  chip.append(avatar, name);
  slot.append(chip);
}

export async function initTopbar() {
  await loadMe();
  renderTopbar();
  return state.user;
}

/** 未登录时跳转登录页，并带上返回地址。 */
export function requireLogin() {
  if (state.user) return true;
  const next = encodeURIComponent(location.pathname + location.search);
  location.href = `/login.html?next=${next}`;
  return false;
}
