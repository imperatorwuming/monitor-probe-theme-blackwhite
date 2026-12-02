import manifest from "../theme.json";
import { normalizeHistory, normalizeSnapshot, timeWindow } from "./data.js";

const configPath = `/api/themes/${manifest.short}/config`;

export class HubError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function request(path, options = {}, signal) {
  let response;
  try {
    const limit = AbortSignal.timeout(15_000);
    response = await fetch(path, {
      ...options, credentials: "same-origin",
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw new HubError("与监控中心的连接失败", 0, { cause: error });
  }
  if (!response.ok) {
    const detail = response.headers.get("content-type")?.startsWith("text/plain") ? (await response.text()).trim().slice(0, 180) : "";
    throw new HubError(detail || `监控中心返回 HTTP ${response.status}`, response.status);
  }
  if (response.status === 204) return null;
  try { return await response.json(); }
  catch { throw new HubError("监控中心返回了无法读取的数据", response.status); }
}

export async function site(signal) {
  const data = await request("/api/me", {}, signal);
  if (typeof data?.authed !== "boolean" || typeof data.public_page !== "boolean") throw new HubError("站点状态格式有误", 200);
  return data;
}
export const nodes = async (signal) => normalizeSnapshot(await request("/api/nodes", {}, signal));
export async function history(id, { hours, limit, first, last, now = Date.now(), series }, signal) {
  const window = timeWindow(hours, limit, first, last, now);
  if (window.first >= window.last) return normalizeHistory({ metrics: [], ping: [] }, window);
  const query = new URLSearchParams({ hours: window.hours, points: "720", ...(series ? { series } : {}) });
  const saved = await request(`/api/nodes/${id}/metrics?${query}`, {}, signal);
  return normalizeHistory(saved, { ...window, whole: first === undefined && last === undefined });
}

export const configFields = manifest.config.filter((field) => field.type !== "title");
function fits(field, value) {
  return field.type === "select" ? field.options.some((option) => option.value === value) : typeof value === typeof field.default;
}
export function configDefaults(saved = {}) {
  return Object.fromEntries(configFields.map((field) => [
    field.key, fits(field, saved?.[field.key]) ? saved[field.key] : field.default,
  ]));
}
export async function settings(signal) {
  try { return configDefaults(await request(configPath, {}, signal)); }
  catch { return configDefaults(); }
}
export async function saveSettings(changes, signal) {
  const current = await request(configPath, {}, signal);
  if (!current || typeof current !== "object" || Array.isArray(current)) throw new Error("主题设置响应格式有误");
  const next = { ...current };
  for (const field of configFields) {
    const value = changes[field.key];
    if (!fits(field, value)) continue;
    if (value === field.default) delete next[field.key];
    else next[field.key] = value;
  }
  await request(configPath, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) }, signal);
  return configDefaults(next);
}

export function subscribeSnapshots({ update, error, connected }) {
  let stop = () => {};
  function restart() {
    stop();
    if (document.hidden) return;
    const controller = new AbortController();
    const { signal } = controller;
    const url = new URL("/api/ws", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    if (typeof DecompressionStream === "function") url.search = "?gzip";
    let socket, watchdog, retryTimer, received = false, reconnecting = false, reading = false;
    let decoded = Promise.resolve();
    stop = () => {
      controller.abort();
      clearTimeout(watchdog);
      clearTimeout(retryTimer);
      socket?.close();
    };
    async function getSnapshot() {
      if (signal.aborted || reading) return;
      reading = true;
      try {
        const result = await nodes(signal);
        if (!signal.aborted && !received) {
          connected("poll");
          update(result);
        }
      } catch (reason) {
        if (!signal.aborted && !received) error(reason);
      } finally {
        reading = false;
      }
    }
    function retry() {
      if (signal.aborted || reconnecting) return;
      reconnecting = true;
      received = false;
      clearTimeout(watchdog);
      socket?.close();
      retryTimer = setTimeout(restart, 12_000);
      void getSnapshot();
    }
    function watch() {
      clearTimeout(watchdog);
      watchdog = setTimeout(retry, 10_000);
    }
    void getSnapshot();
    try {
      socket = new WebSocket(url);
      socket.addEventListener("error", retry);
      socket.addEventListener("close", retry);
      socket.addEventListener("message", ({ data }) => {
        decoded = decoded.then(async () => {
          if (signal.aborted || reconnecting) return;
          const raw = typeof data === "string" ? data :
            await new Response(data.stream().pipeThrough(new DecompressionStream("gzip"))).text();
          if (signal.aborted || reconnecting) return;
          const snapshot = normalizeSnapshot(JSON.parse(raw));
          received = true;
          connected("live");
          update(snapshot);
          watch();
        }).catch(() => {});
      });
      watch();
    } catch { retry(); }
  }
  document.addEventListener("visibilitychange", restart);
  restart();
  return () => { document.removeEventListener("visibilitychange", restart); stop(); };
}
