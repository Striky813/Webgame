// 用 DevTools 协议截取指定视口的页面（headless 窗口有最小宽度限制，用设备模拟绕过）
import fs from "node:fs";

const [url = "http://localhost:8080/", out = "shot.png", w = "390", h = "844"] = process.argv.slice(2);
const width = Number(w), height = Number(h);
const base = `http://127.0.0.1:${process.env.CDP_PORT || 9333}`;

async function waitDevtools() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${base}/json/version`);
      if (r.ok) return;
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("DevTools 端口未就绪");
}

await waitDevtools();
const target = await fetch(`${base}/json/new?url=about:blank`, { method: "PUT" }).then((r) => r.json());
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res) => pending.set(id, res));
};

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width, height, deviceScaleFactor: 2, mobile: true,
  screenWidth: width, screenHeight: height,
});
await send("Emulation.setTouchEmulationEnabled", { enabled: true });
await send("Page.navigate", { url });
await new Promise((r) => setTimeout(r, 3000));

const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
ws.close();
console.log(`saved ${out} ${width}x${height}`);
