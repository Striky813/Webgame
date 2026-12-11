// 登录 -> 个人资料的端到端截图（通过 CDP 真实操作页面）
import fs from "node:fs";

const base = process.env.SITE || "http://localhost:8080";
const cdp = `http://127.0.0.1:${process.env.CDP_PORT || 9333}`;
const username = process.env.SHOT_USER || "demo_player";
const password = process.env.SHOT_PASS || "demo123456";

async function waitDevtools() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${cdp}/json/version`)).ok) return;
    } catch { /* 未就绪 */ }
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
  await wait(400);
  const res = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path, Buffer.from(res.result.data, "base64"));
  console.log("saved", path);
}

await send("Page.enable");
await send("Runtime.enable");

// 注册/登录页
await send("Page.navigate", { url: `${base}/login.html` });
await wait(1200);
await shot("docs/stage3-login.png", 1280, 900);

// 真实填写并提交登录表单
await evaluate(`
  (() => {
    const form = document.querySelector("#login-form");
    form.querySelector("[name=username]").value = ${JSON.stringify(username)};
    form.querySelector("[name=password]").value = ${JSON.stringify(password)};
    form.requestSubmit();
    return true;
  })()
`);
await wait(2500);
const path = await evaluate("location.pathname");
if (path !== "/") {
  const errText = await evaluate("document.querySelector('#form-error')?.textContent || '(无错误提示)'");
  throw new Error(`登录失败：${errText}（当前路径 ${path}）`);
}

// 个人资料页
await send("Page.navigate", { url: `${base}/profile.html` });
await wait(1500);
await shot("docs/stage3-profile.png", 1280, 900);
await shot("docs/stage3-profile-mobile.png", 390, 900);

// 滚到页面底部，截图战绩区域
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
await evaluate("window.scrollTo(0, document.body.scrollHeight)");
await wait(700);
await shot("docs/stage8-profile-records.png", 1280, 900);

// 注册页
await send("Page.navigate", { url: `${base}/register.html` });
await wait(1000);
await shot("docs/stage3-register.png", 1280, 900);

// 大厅（已登录状态）
await send("Page.navigate", { url: `${base}/` });
await wait(1500);
await shot("docs/stage3-lobby.png", 1280, 860);

ws.close();
