/**
 * 动效引擎（纯装饰层，不涉及任何业务逻辑与接口）。
 *
 * - 氛围粒子：缓慢漂浮的微光点，形成持续运动感
 * - 鼠标柔光：跟随指针的低亮度光斑（仅桌面指针设备）
 * - 卡片 3D 倾斜 + 鼠标位置高光
 * - 滚动入场：元素进入视口时淡入上移，同组依次出现
 * - 顶部阅读进度条
 * - 按钮水波反馈
 *
 * 全部尊重 prefers-reduced-motion；标签页隐藏时暂停粒子绘制。
 */

const reduceMotion = () =>
  Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

const finePointer = () =>
  Boolean(window.matchMedia && window.matchMedia("(pointer: fine)").matches);

let fxStarted = false;

/* ---------------- 氛围粒子 ---------------- */
function initParticles() {
  const canvas = document.querySelector("#fx-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const isSmall = window.innerWidth < 760;
  const count = isSmall ? 22 : 46;
  let w = 0;
  let h = 0;
  let dpr = 1;
  let raf = null;
  let last = 0;
  const dots = [];

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawn() {
    dots.length = 0;
    for (let i = 0; i < count; i += 1) {
      dots.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: Math.random() * 1.5 + 0.5,
        vx: (Math.random() - 0.5) * 0.16,
        vy: (Math.random() - 0.5) * 0.16,
        base: Math.random() * 0.42 + 0.12,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  function draw(now) {
    raf = window.requestAnimationFrame(draw);
    if (now - last < 28) return; // 约 36fps，足够平滑且省电
    last = now;

    ctx.clearRect(0, 0, w, h);

    // 相邻光点之间的极淡连线，营造「网络」感
    for (let i = 0; i < dots.length; i += 1) {
      for (let j = i + 1; j < dots.length; j += 1) {
        const dx = dots[i].x - dots[j].x;
        const dy = dots[i].y - dots[j].y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 > 14000) continue;
        const alpha = (1 - dist2 / 14000) * 0.09;
        ctx.strokeStyle = `rgba(140, 156, 255, ${alpha})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(dots[i].x, dots[i].y);
        ctx.lineTo(dots[j].x, dots[j].y);
        ctx.stroke();
      }
    }

    for (const dot of dots) {
      dot.x += dot.vx;
      dot.y += dot.vy;
      if (dot.x < -20) dot.x = w + 20;
      if (dot.x > w + 20) dot.x = -20;
      if (dot.y < -20) dot.y = h + 20;
      if (dot.y > h + 20) dot.y = -20;

      const twinkle = 0.65 + 0.35 * Math.sin(now / 1800 + dot.phase);
      ctx.beginPath();
      ctx.fillStyle = `rgba(158, 170, 255, ${dot.base * twinkle})`;
      ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function start() {
    if (raf !== null) return;
    raf = window.requestAnimationFrame(draw);
  }
  function stop() {
    if (raf === null) return;
    window.cancelAnimationFrame(raf);
    raf = null;
  }

  resize();
  spawn();
  start();

  window.addEventListener("resize", () => {
    resize();
    spawn();
  }, { passive: true });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else start();
  });
}

/* ---------------- 鼠标柔光 ---------------- */
function initCursorGlow() {
  if (!finePointer() || reduceMotion()) return;
  const glow = document.querySelector(".cursor-glow");
  if (!glow) return;
  let raf = null;
  let x = window.innerWidth * 0.5;
  let y = window.innerHeight * 0.35;

  const apply = () => {
    raf = null;
    glow.style.setProperty("--cx", `${x}px`);
    glow.style.setProperty("--cy", `${y}px`);
  };

  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    x = event.clientX;
    y = event.clientY;
    document.body.classList.add("has-pointer");
    if (raf === null) raf = window.requestAnimationFrame(apply);
  }, { passive: true });

  document.addEventListener("pointerleave", () => {
    document.body.classList.remove("has-pointer");
  });
}

/* ---------------- 卡片 3D 倾斜 ---------------- */
function initCardTilt() {
  if (!finePointer() || reduceMotion()) return;

  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const card = event.target.closest && event.target.closest(".game-card");
    if (!card || card.classList.contains("skeleton")) return;
    const rect = card.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    const max = 7;
    card.style.setProperty("--ry", `${(px - 0.5) * 2 * max}deg`);
    card.style.setProperty("--rx", `${(0.5 - py) * 2 * max}deg`);
    card.style.setProperty("--mx", `${px * 100}%`);
    card.style.setProperty("--my", `${py * 100}%`);
    card.style.setProperty("--px", `${(px - 0.5) * 2}`);
    card.style.setProperty("--py", `${(py - 0.5) * 2}`);
  }, { passive: true });

  document.addEventListener("pointerout", (event) => {
    const card = event.target.closest && event.target.closest(".game-card");
    if (!card) return;
    if (event.relatedTarget && card.contains(event.relatedTarget)) return;
    card.style.removeProperty("--rx");
    card.style.removeProperty("--ry");
    card.style.removeProperty("--mx");
    card.style.removeProperty("--my");
    card.style.removeProperty("--px");
    card.style.removeProperty("--py");
  }, { passive: true });
}

/* ---------------- 滚动入场 ---------------- */
const REVEAL_SELECTORS = [
  ".hero .hero-copy",
  ".hero-orbit",
  ".sec-head",
  ".detail-hero",
  ".detail-body > *",
  ".rooms-section",
  ".side-card",
  ".panel",
  ".profile-hero",
  ".stat-grid",
  ".auth-panel",
  ".auth-brand-title",
  ".room-bar",
  ".room-layout > *",
  ".steps .step",
  ".state",
];

let revealObserver = null;

/** 兜底：把当前已经在视口里的元素立刻显示出来（避免隐藏容器切换后卡在透明状态）。 */
function revealVisibleNow() {
  document.querySelectorAll(".reveal:not(.is-in)").forEach((node) => {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return; // 仍在 display:none 里，等下次刷新
    if (rect.top < window.innerHeight && rect.bottom > 0) node.classList.add("is-in");
  });
}

function initReveal() {
  if (reduceMotion()) {
    // 关闭动效时不要留下透明元素
    document.querySelectorAll(".reveal").forEach((node) => node.classList.add("is-in"));
    return;
  }
  if (!revealObserver) {
    revealObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          revealObserver.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
  }

  REVEAL_SELECTORS.forEach((selector) => {
    document.querySelectorAll(selector).forEach((node, index) => {
      if (node.classList.contains("reveal") || node.classList.contains("hidden")) return;
      // 隐藏容器里的内容先不加动画，等它真正显示出来再处理
      if (node.closest(".hidden")) return;
      node.classList.add("reveal");
      node.style.setProperty("--d", String(index % 6));
      revealObserver.observe(node);
    });
  });

  // 双保险：下一帧把已在视口内的元素显示出来
  window.requestAnimationFrame(() => window.setTimeout(revealVisibleNow, 80));
}

/* ---------------- 滚动进度 ---------------- */
function initScrollProgress() {
  const bar = document.querySelector(".scroll-progress");
  if (!bar) return;
  let raf = null;
  const update = () => {
    raf = null;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    bar.style.setProperty("--p", String(p));
  };
  window.addEventListener("scroll", () => {
    if (raf === null) raf = window.requestAnimationFrame(update);
  }, { passive: true });
  update();
}

/* ---------------- 按钮文案包裹（悬停放大用） ---------------- */
function wrapButtonLabels() {
  document.querySelectorAll(".btn:not([data-labeled])").forEach((btn) => {
    btn.dataset.labeled = "1";
    if (btn.querySelector(".btn-label, svg")) return;
    const text = btn.textContent.trim();
    if (!text) return;
    const span = document.createElement("span");
    span.className = "btn-label";
    span.textContent = text;
    btn.replaceChildren(span);
  });
}

/* ---------------- 指针光圈 ---------------- */
function initCursorRing() {
  if (!finePointer() || reduceMotion()) return;
  const ring = document.querySelector(".cursor-ring");
  if (!ring) return;

  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    ring.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0)`;
    document.body.classList.add("has-pointer");
  }, { passive: true });

  document.addEventListener("pointerover", (event) => {
    const hot = event.target.closest && event.target.closest("a, button, input, .game-card, .rail-link, .player-tile, .avatar-option");
    ring.classList.toggle("is-hot", Boolean(hot));
  }, { passive: true });

  document.addEventListener("pointerdown", () => ring.classList.add("is-press"), { passive: true });
  document.addEventListener("pointerup", () => ring.classList.remove("is-press"), { passive: true });
  document.addEventListener("pointerleave", () => document.body.classList.remove("has-pointer"));
}

/* ---------------- 点击圆环扩散 ---------------- */
function initBurst() {
  document.addEventListener("pointerdown", (event) => {
    const target = event.target.closest && event.target.closest(".btn, .rail-link, .nav-link, .game-card-link, .avatar-option");
    if (!target) return;
    const span = document.createElement("span");
    span.className = "burst";
    span.style.left = `${event.clientX}px`;
    span.style.top = `${event.clientY}px`;
    span.setAttribute("aria-hidden", "true");
    document.body.append(span);
    window.setTimeout(() => span.remove(), 580);
  }, { passive: true });
}

/* ---------------- 启动 ---------------- */
function initFx() {
  if (fxStarted) return;
  fxStarted = true;

  // 注入装饰层（不改动页面原有结构，只追加固定定位的装饰节点）
  if (!document.querySelector(".cursor-glow")) {
    const glow = document.createElement("div");
    glow.className = "cursor-glow";
    glow.setAttribute("aria-hidden", "true");
    document.body.append(glow);
  }
  if (!document.querySelector(".cursor-ring")) {
    const ring = document.createElement("div");
    ring.className = "cursor-ring";
    ring.setAttribute("aria-hidden", "true");
    document.body.append(ring);
  }
  if (!document.querySelector(".scroll-progress")) {
    const progress = document.createElement("div");
    progress.className = "scroll-progress";
    progress.setAttribute("aria-hidden", "true");
    document.body.append(progress);
  }
  if (!document.querySelector("#fx-canvas")) {
    const canvas = document.createElement("canvas");
    canvas.id = "fx-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
  }

  wrapButtonLabels();
  initParticles();
  initCursorGlow();
  initCursorRing();
  initCardTilt();
  initReveal();
  initScrollProgress();
  initBurst();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initFx, { once: true });
} else {
  initFx();
}

// 页面动态插入内容后，可以派发 fx:refresh 让新元素也具备入场动画
window.addEventListener("fx:refresh", () => {
  wrapButtonLabels();
  initReveal();
  window.setTimeout(revealVisibleNow, 120);
});
