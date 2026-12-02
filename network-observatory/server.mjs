import { createServer } from "node:http";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { monitorInventory, readSession, redactPublished } from "./monitor-hub.mjs";

const require = createRequire(import.meta.url);
const { jsonState } = require("./plugin/src/json-state.js");
const { registerNativeController } = require("./plugin/src/native-controller.js");
const prefix = "/blackwhite-observatory";
const anonymousSummaries = new Set([prefix + "/v3/public/routes", prefix + "/v3/public/speeds"]);
const legacyWorkerRoute = /^\/blackwhite-observatory\/v1\/nodes\/[^/]+\/(verify|heartbeat)$/;
const workerRoute = /^\/blackwhite-observatory\/v2\/workers\/(node|probe)\/[^/]+\/(verify|heartbeat|poll|result|maintenance|update-policy)$/;
const maxJson = 131_072;
const maxResult = 1_000_000;

function respond(response, status, payload) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(payload));
}

function endpoint(base, pathname) {
  const url = new URL(base);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Monitor 地址需要是 HTTP(S) 来源");
  }
  url.pathname = pathname;
  return url;
}

async function readBody(request, maximum) {
  if (Number(request.headers["content-length"]) > maximum) throw new RangeError("请求内容超过上限");
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maximum) throw new RangeError("请求内容超过上限");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const emptyStatus = { statusCode: 200, setHeader() {}, end() {} };
const missing = (error) => error?.code === "ENOENT";
const adminPrincipal = { type: "user", roles: ["admin"] };

export async function createObservatory({ hub, origin, storageDir, cookieFile, now = Date.now, fetcher = fetch }) {
  const publicOrigin = endpoint(origin, "/").origin;
  endpoint(hub, "/");
  await mkdir(storageDir, { recursive: true, mode: 0o700 });
  const credentialState = jsonState(resolve(storageDir, "credentials.json"), missing, () => ({ nodes: {} }), (value) => {
    if (!value?.nodes || typeof value.nodes !== "object" || Array.isArray(value.nodes)) throw new Error("凭证文件格式有误");
    return { nodes: value.nodes };
  });
  let adminNodes;
  let adminUpdated = 0;
  let lastInventorySync = -Infinity;
  let publicNodesRequest;
  let activePublicCount = 0;
  const routes = [];
  const controller = registerNativeController({
    server: {
      route(method, pattern, run) {
        const compiled = pattern.split("/").map((part) => part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/");
        routes.push({ method, pattern, match: new RegExp("^" + compiled + "$"), run });
      },
      async call(method) {
        if (method !== "admin:listClients") throw new Error("未配置此监控中心接口");
        const serviceCookie = cookieFile ? readSession(await readFile(cookieFile, "utf8").catch(() => "")) : null;
        if (serviceCookie) {
          try { await refreshAdmin(serviceCookie); } catch { /* A valid browser session can refresh inventory. */ }
        }
        const live = await publicInventory();
        const known = now() - adminUpdated < 15 * 60_000 ? adminNodes ?? [] : [];
        if (live === null) return known;
        const result = new Map(live.map((node) => [node.uuid, node]));
        for (const node of known) {
          if (result.has(node.uuid)) result.set(node.uuid, { ...node, ...result.get(node.uuid), ip: node.ip, ipv6: node.ipv6 });
          else if (node.hidden) result.set(node.uuid, node);
        }
        return [...result.values()];
      },
    },
    storageDir,
    isMissingFile: missing,
    deferInitialTick: true,
    respond,
    authorized(request, response) {
      if (request.context?.principal === adminPrincipal) return true;
      respond(response, 401, { error: "请先登录监控中心管理后台" });
      return false;
    },
    readBody(request) {
      if (!request.body) throw new Error("请求内容为空");
      return JSON.parse(request.body);
    },
    readState: credentialState.read,
    writeState: (state) => credentialState.write({ nodes: state.nodes }),
  });

  async function hubRead(path, cookie) {
    const response = await fetcher(endpoint(hub, path), {
      headers: { Accept: "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("监控中心请求失败");
    return await response.json();
  }

  async function refreshAdmin(cookie) {
    const body = await hubRead("/api/nodes", cookie);
    if (body?.admin !== true) return false;
    const nodes = monitorInventory(body);
    if (JSON.stringify(nodes) !== JSON.stringify(adminNodes)) lastInventorySync = -Infinity;
    adminNodes = nodes;
    adminUpdated = now();
    return true;
  }

  function publicInventory() {
    // Share only in-flight reads. Revoking publication takes effect on the next request.
    publicNodesRequest ??= hubRead("/api/nodes").then((body) => body === null ? null : monitorInventory(body))
      .finally(() => { publicNodesRequest = undefined; });
    return publicNodesRequest;
  }

  let refreshPromise;
  async function refreshController() {
    if (refreshPromise) return refreshPromise;
    if (now() - lastInventorySync < 5000) return;
    lastInventorySync = now();
    refreshPromise = controller.tick().finally(() => { refreshPromise = undefined; });
    return refreshPromise;
  }
  await refreshController();
  const timer = setInterval(() => void refreshController(), 60_000);
  timer.unref();

  const server = createServer({ requestTimeout: 20_000, headersTimeout: 8_000 }, async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Vary", "Cookie");
    let countedPublic = false;
    try {
      if (!request.url?.startsWith(prefix + "/")) return respond(response, 404, { error: "未找到接口" });
      const path = request.url.split("?", 1)[0];
      const route = routes.find((candidate) => candidate.method === request.method && candidate.match.test(path));
      if (!route) return respond(response, 404, { error: "未找到观测接口" });
      const worker = legacyWorkerRoute.test(path) || (workerRoute.test(path) && request.method !== "PUT");
      const share = route.pattern === prefix + "/v3/shares/:token";
      if (anonymousSummaries.has(path)) {
        if (activePublicCount >= 96) return respond(response, 503, { error: "观测服务繁忙" });
        activePublicCount++;
        countedPublic = true;
        const nodes = await publicInventory();
        if (nodes === null) return respond(response, 401, { error: "公开状态页已关闭" });
        const visible = new Set(nodes.filter((node) => !node.hidden).map((node) => node.uuid));
        const projection = { ...emptyStatus, end(data) {
          const body = JSON.parse(data);
          respond(response, this.statusCode, this.statusCode === 200 ? redactPublished(body, visible) : body);
        } };
        return await route.run(request, projection);
      }
      if (!(worker || share)) {
        if (request.method !== "GET" && request.headers.origin !== publicOrigin) {
          return respond(response, 403, { error: "请求来源与状态页不一致" });
        }
        const cookie = readSession(request.headers.cookie);
        const session = cookie ? await hubRead("/api/me", cookie) : null;
        if (session?.authed !== true) return respond(response, 401, { error: "请先登录监控中心管理后台" });
        if (now() - adminUpdated >= 5000 || !adminNodes) {
          if (!await refreshAdmin(cookie)) return respond(response, 401, { error: "监控中心登录已失效" });
        }
        request.context = { principal: adminPrincipal };
        await refreshController();
      }
      if (["PUT", "POST", "DELETE"].includes(request.method)) {
        request.body = await readBody(request, worker && path.endsWith("/result") ? maxResult : maxJson);
      }
      await route.run(request, response);
      if (!response.headersSent) respond(response, 500, { error: "观测服务未能完成请求" });
    } catch (error) {
      if (!response.headersSent) respond(response, error instanceof RangeError ? 413 : 503, {
        error: error instanceof RangeError ? error.message : "观测服务或监控中心暂不可用",
      });
    } finally {
      if (countedPublic) activePublicCount--;
    }
  });
  server.on("close", () => clearInterval(timer));
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === await realpath(process.argv[1]).catch(() => undefined)) {
  const hub = process.env.MONITOR_HUB ?? "http://127.0.0.1:9911";
  const origin = process.env.BLACKWHITE_PUBLIC_ORIGIN;
  if (!origin) throw new Error("请设置 BLACKWHITE_PUBLIC_ORIGIN");
  const server = await createObservatory({
    hub,
    origin,
    storageDir: resolve(process.env.BLACKWHITE_OBSERVATORY_DATA ?? "./data"),
    cookieFile: process.env.BLACKWHITE_MONITOR_SESSION_FILE,
  });
  const port = Number(process.env.BLACKWHITE_OBSERVATORY_PORT ?? 9912);
  const host = process.env.BLACKWHITE_OBSERVATORY_LISTEN ?? "127.0.0.1";
  server.listen(port, host, () => console.log(`BlackWhite 网络观测监听 ${host}:${port}`));
}
