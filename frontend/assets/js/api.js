/**
 * 极简 API 封装。所有请求同源，Cookie 自动携带（登录态使用 HttpOnly Cookie）。
 */

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiGet(path) {
  let res;
  try {
    res = await fetch(path, {
      headers: { Accept: "application/json" },
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("网络连接失败，请确认服务已启动", 0);
  }
  if (!res.ok) throw new ApiError(await errorMessage(res), res.status);
  return res.json();
}

export async function apiSend(path, { method = "POST", body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("网络连接失败，请确认服务已启动", 0);
  }
  if (!res.ok) throw new ApiError(await errorMessage(res), res.status);
  return res.status === 204 ? null : res.json();
}

async function errorMessage(res) {
  try {
    const data = await res.json();
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail) && data.detail.length) {
      // Pydantic 校验错误，取第一条的说明并转成通用提示
      return "输入内容不符合要求，请检查后重试";
    }
  } catch {
    /* 非 JSON 错误响应 */
  }
  if (res.status === 401) return "请先登录";
  if (res.status === 429) return "操作过于频繁，请稍后再试";
  return `请求失败（HTTP ${res.status}）`;
}

/** 把纯文本安全地写入元素，避免注入。 */
export function setText(el, text) {
  if (el) el.textContent = text ?? "";
}
