// 房间与游戏流程截图：登录 -> 游戏详情 -> 创建房间 -> 等机器人加入 -> 开始游戏
import fs from "node:fs";

const base = process.env.SITE || "http://localhost:8080";
const cdp = `http://127.0.0.1:${process.env.CDP_PORT || 9333}`;
const username = process.env.SHOT_USER || "demo_player";
const password = process.env.SHOT_PASS || "demo123456";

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
async function shot(path, width, height) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  await wait(500);
  const res = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path, Buffer.from(res.result.data, "base64"));
  console.log("saved", path);
}

await send("Page.enable");
await send("Runtime.enable");

await send("Page.navigate", { url: `${base}/login.html` });
await wait(1200);
await evaluate(`
  (() => {
    const form = document.querySelector("#login-form");
    form.querySelector("[name=username]").value = ${JSON.stringify(username)};
    form.querySelector("[name=password]").value = ${JSON.stringify(password)};
    form.requestSubmit();
    return true;
  })()
`);
await wait(2400);
if ((await evaluate("location.pathname")) !== "/") throw new Error("登录失败");

await send("Page.navigate", { url: `${base}/game.html?slug=snake_arena` });
await wait(1600);
await shot("docs/stage5-game-rooms.png", 1280, 900);

await evaluate("document.querySelector('#create-room-btn').click()");
await wait(2500);
const roomPath = await evaluate("location.pathname + location.search");
if (!roomPath.includes("/room.html")) throw new Error(`创建房间失败: ${roomPath}`);

// 等机器人加入
let joined = false;
for (let i = 0; i < 30; i++) {
  const count = await evaluate("document.querySelectorAll('#player-list .player-item').length");
  if (count >= 2) { joined = true; break; }
  await wait(500);
}
if (!joined) throw new Error("队友没有加入房间（机器人是否在运行？）");
await shot("docs/stage5-room-waiting.png", 1280, 900);

// 开始游戏
await evaluate("document.querySelector('#start-btn').click()");
await wait(3200);
const playing = await evaluate("!document.querySelector('#game-stage').classList.contains('hidden')");
if (!playing) throw new Error("游戏没有开始");
await shot("docs/stage5-game.png", 1280, 900);
await shot("docs/stage5-game-mobile.png", 390, 844);

// 等结算浮层出现（机器人以 suicide 模式运行，会很快撞墙）
let resultVisible = false;
for (let i = 0; i < 40; i++) {
  await wait(500);
  const hidden = await evaluate("document.querySelector('#game-result').classList.contains('hidden')");
  if (!hidden) { resultVisible = true; break; }
}
if (resultVisible) await shot("docs/stage5-result.png", 1280, 900);
console.log("RESULT", resultVisible);

console.log("ROOM", roomPath);
ws.close();
