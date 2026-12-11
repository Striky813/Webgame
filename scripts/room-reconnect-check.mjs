// 验证房间页断线重连：注入探针记录 WebSocket -> 主动断开 -> 出现断线提示 -> 自动重连成功
import fs from "node:fs";

const base = process.env.SITE || "http://localhost:8080";
const cdp = `http://127.0.0.1:${process.env.CDP_PORT || 9333}`;

async function waitDevtools() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${cdp}/json/version`)).ok) return; } catch { /* 等待 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("DevTools 未就绪");
}

await waitDevtools();
const target = await fetch(`${cdp}/json/new?url=about:blank`, { method: "PUT" }).then((r) => r.json());
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
const send = (method, params = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res) => pending.set(id, res));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expression) => {
  const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails));
  return res.result?.result?.value;
};

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

// 记录页面创建的每个 WebSocket，便于从外部主动断开
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `(() => {
    const Native = window.WebSocket;
    window.__sockets = [];
    class Tracked extends Native {
      constructor(...args) { super(...args); window.__sockets.push(this); }
    }
    window.WebSocket = Tracked;
  })();`,
});

await send("Page.navigate", { url: `${base}/login.html` });
await wait(1200);
await evaluate(`
  (() => {
    const form = document.querySelector("#login-form");
    form.querySelector("[name=username]").value = "demo_player";
    form.querySelector("[name=password]").value = "demo123456";
    form.requestSubmit();
    return true;
  })()
`);
await wait(2200);
if ((await evaluate("location.pathname")) !== "/") throw new Error("登录失败");

await send("Page.navigate", { url: `${base}/game.html?slug=snake_arena` });
await wait(1500);
await evaluate("document.querySelector('#create-room-btn').click()");
await wait(2000);

const roomId = await evaluate("new URLSearchParams(location.search).get('id')");
const before = await evaluate("document.querySelector('#conn-state').textContent");
console.log("房间:", roomId, "初始状态:", before);

// 主动断开当前 WebSocket（模拟网络中断）
await evaluate("window.__sockets[window.__sockets.length - 1].close()");
await wait(400);
const bannerVisible = await evaluate("!document.querySelector('#conn-banner').classList.contains('hidden')");
const offlineText = await evaluate("document.querySelector('#conn-state').textContent");
console.log("断开后 提示可见:", bannerVisible, "状态:", offlineText);

// 等待自动重连
let reconnected = false;
for (let i = 0; i < 20; i++) {
  await wait(600);
  if ((await evaluate("document.querySelector('#conn-state').textContent")) === "已连接") {
    reconnected = true;
    break;
  }
}
const players = await evaluate("document.querySelectorAll('#player-list .player-item').length");
const fatal = await evaluate("!document.querySelector('#room-error').classList.contains('hidden')");
console.log("重连后 状态:", reconnected ? "已连接" : "未连接", "玩家数:", players, "致命错误:", fatal);

const res = await send("Page.captureScreenshot", { format: "png" });
fs.writeFileSync("docs/stage4-reconnect.png", Buffer.from(res.result.data, "base64"));

const ok = bannerVisible && reconnected && players >= 1 && !fatal;
console.log(ok ? "RECONNECT OK" : "RECONNECT FAILED");
process.exitCode = ok ? 0 : 1;
ws.close();
