/**
 * 通用交互工具（纯表现层，不涉及任何接口约定）。
 *
 * 提供：Toast 提示、按钮加载态、表单字段校验反馈、复制到剪贴板、
 * 数字滚动、状态标签变化高亮、顶栏滚动阴影。
 */

const reduceMotion = () =>
  Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

/* ---------------- Toast ---------------- */

let toastHost = null;

function ensureToastHost() {
  if (toastHost && document.body.contains(toastHost)) return toastHost;
  toastHost = document.createElement("div");
  toastHost.className = "toast-stack";
  toastHost.setAttribute("aria-live", "polite");
  document.body.append(toastHost);
  return toastHost;
}

const TOAST_ICON = { success: "✓", error: "!", info: "i" };

/**
 * 轻提示。kind: success | error | info
 * @returns {HTMLElement} toast 节点
 */
export function toast(message, { kind = "info", duration = 3200 } = {}) {
  const host = ensureToastHost();
  const node = document.createElement("div");
  node.className = "toast";
  node.dataset.kind = kind;
  node.setAttribute("role", kind === "error" ? "alert" : "status");

  const icon = document.createElement("span");
  icon.className = "toast-icon";
  icon.textContent = TOAST_ICON[kind] || TOAST_ICON.info;
  icon.setAttribute("aria-hidden", "true");

  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;

  node.append(icon, text);
  host.append(node);

  // 最多同时显示 4 条，超出移除最早的
  while (host.childElementCount > 4) host.firstElementChild.remove();

  if (duration > 0) {
    window.setTimeout(() => dismissToast(node), duration);
  }
  return node;
}

function dismissToast(node) {
  if (!node || !node.isConnected) return;
  node.classList.add("is-leaving");
  window.setTimeout(() => node.remove(), reduceMotion() ? 0 : 200);
}

/* ---------------- 按钮加载态 ---------------- */

/** 写入按钮文案；如果按钮用了 .btn-label 包裹（悬停放大），只改包裹层。 */
export function setButtonLabel(btn, text) {
  if (!btn) return;
  const label = btn.querySelector(".btn-label");
  if (label) label.textContent = text;
  else btn.textContent = text;
}

/**
 * 切换按钮加载态：文案保持可读（外层显示 spinner），并阻止重复点击。
 * @param {HTMLButtonElement|HTMLAnchorElement} btn
 * @param {boolean} loading
 * @param {string} [label] 结束后要恢复/替换的文案
 */
export function setLoading(btn, loading, label) {
  if (!btn) return;
  if (loading) {
    if (!btn.dataset.idleLabel) btn.dataset.idleLabel = btn.textContent.trim();
    btn.classList.add("is-loading");
    btn.setAttribute("aria-busy", "true");
    if ("disabled" in btn) btn.disabled = true;
  } else {
    btn.classList.remove("is-loading");
    btn.removeAttribute("aria-busy");
    if ("disabled" in btn) btn.disabled = false;
    const idle = btn.dataset.idleLabel;
    if (label !== undefined) setButtonLabel(btn, label);
    else if (idle) setButtonLabel(btn, idle);
    delete btn.dataset.idleLabel;
  }
}

/* ---------------- 表单字段校验 ---------------- */

function fieldOf(input) {
  return input?.closest?.(".field") || null;
}

function ensureErrorNode(field) {
  let node = field.querySelector(".field-error");
  if (!node) {
    node = document.createElement("p");
    node.className = "field-error";
    node.setAttribute("role", "alert");
    field.append(node);
  }
  return node;
}

/** 标记字段错误，并播放轻微抖动（同一错误重复提交时也会重新抖）。 */
export function showFieldError(input, message) {
  const field = fieldOf(input);
  if (!field) return;
  field.classList.remove("is-invalid");
  field.classList.remove("is-valid");
  // 强制回流以便重复触发动画
  void field.offsetWidth;
  field.classList.add("is-invalid");
  input?.setAttribute("aria-invalid", "true");
  ensureErrorNode(field).textContent = message;
}

/** 清除字段错误/成功标记。 */
export function clearFieldError(input) {
  const field = fieldOf(input);
  if (!field) return;
  field.classList.remove("is-invalid", "is-valid");
  input?.removeAttribute("aria-invalid");
  const node = field.querySelector(".field-error");
  if (node) node.remove();
}

/** 标记字段通过校验（绿色描边，不显示文字）。 */
export function markFieldValid(input) {
  const field = fieldOf(input);
  if (!field) return;
  field.classList.remove("is-invalid");
  field.classList.add("is-valid");
  input?.removeAttribute("aria-invalid");
  const node = field.querySelector(".field-error");
  if (node) node.remove();
}

/** 抖动一个容器（提交失败时的整体反馈）。 */
export function shake(node) {
  if (!node || reduceMotion()) return;
  node.classList.remove("is-shaking");
  void node.offsetWidth;
  node.classList.add("is-shaking");
  window.setTimeout(() => node.classList.remove("is-shaking"), 400);
}

/* ---------------- 复制 ---------------- */

/**
 * 复制文本。优先 Clipboard API，失败时退回隐藏 textarea + execCommand。
 * 不弹 blocking 的原生 prompt，避免打断用户。
 */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext !== false) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续走兜底方案 */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ---------------- 数字滚动 ---------------- */

const EASE_OUT = (t) => 1 - (1 - t) ** 3;

/**
 * 数字从 0 滚动到目标值（减少动态效果时直接落值）。
 * @param {HTMLElement} node
 * @param {number} target
 * @param {{duration?: number, format?: (v: number) => string}} [opts]
 */
export function countUp(node, target, { duration = 620, format } = {}) {
  if (!node) return;
  const to = Number(target) || 0;
  const fmt = format || ((v) => String(Math.round(v)));
  if (reduceMotion()) {
    node.textContent = fmt(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    node.textContent = fmt(to * EASE_OUT(t));
    if (t < 1) window.requestAnimationFrame(step);
    else node.textContent = fmt(to);
  };
  window.requestAnimationFrame(step);
}

/* ---------------- 状态标签 ---------------- */

/** 更新状态标签文案与 data-status，变化时播放一次高亮。 */
export function setStatusPill(node, status, text) {
  if (!node) return;
  const changed = node.dataset.status !== status;
  node.dataset.status = status ?? "";
  if (text !== undefined) node.textContent = text;
  if (changed && !reduceMotion()) {
    node.classList.remove("is-changed");
    void node.offsetWidth;
    node.classList.add("is-changed");
  }
}

/** 在元素上设置 CSS 变量 --i，用于依次出现的动画节奏。 */
export function setStaggerIndex(node, index) {
  if (node) node.style.setProperty("--i", String(index));
}

/* ---------------- 密码显隐 ---------------- */

function initPasswordToggles() {
  for (const btn of document.querySelectorAll("[data-toggle-password]")) {
    btn.addEventListener("click", () => {
      const input = btn.closest(".field-control")?.querySelector("input");
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", String(show));
      btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
      input.focus({ preventScroll: true });
    });
  }
}

/* ---------------- 顶栏滚动阴影 ---------------- */

function initTopbarScroll() {
  const bar = document.querySelector(".appbar, .topbar");
  if (!bar) return;
  const sync = () => bar.classList.toggle("is-scrolled", window.scrollY > 4);
  sync();
  window.addEventListener("scroll", sync, { passive: true });
}

function init() {
  initPasswordToggles();
  initTopbarScroll();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
