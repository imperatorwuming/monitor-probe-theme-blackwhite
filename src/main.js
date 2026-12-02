import "./style.css";
import { configDefaults, configFields, history, saveSettings, settings, site, subscribeSnapshots } from "./api.js";
import { availableHours, exchangeRates, hour, text, timeWindow } from "./data.js";
import { renderChart } from "./chart.js";
import { offlineReport, reportData } from "./report.js";
import { assets, chartCard, compare, detail, header, home, metrics, reportView, seriesFor, settingsView } from "./views.js";

function localGet(key) {
  try { return localStorage.getItem("blackwhite:" + key); } catch { return null; }
}
function localSet(key, value) {
  try {
    if (value === null) localStorage.removeItem("blackwhite:" + key);
    else localStorage.setItem("blackwhite:" + key, value);
  } catch {}
}
const savedValue = (key, allowed) => allowed.includes(localGet(key)) ? localGet(key) : null;
const identifiers = (value) => value.split(",").filter((id) => /^[1-9]\d*$/.test(id)).map(Number).filter(Number.isSafeInteger);
const favorites = new Set(identifiers(localGet("favorites") ?? ""));
const state = {
  site: null, config: configDefaults(), settingsDraft: configDefaults(), nodes: [], admin: false,
  ready: false, connection: "pending", connectionError: "", selected: new Set(), favorites,
  appearance: savedValue("appearance", ["system", "light", "dark"]),
  layout: savedValue("layout", ["cards", "compact", "table"]),
  search: "", filter: "all", group: "", sort: "sort", hours: 6, metric: "cpu",
  history: new Map(), historyStatus: "idle", historyError: "", ping: new Map(),
  rangeDraft: { first: "", last: "" }, custom: null, rangeOpen: false, rangeError: "",
  report: null, reportCharts: [], saving: false, settingsMessage: "",
};
const workspace = document.querySelector("#workspace");
const masthead = document.querySelector("#masthead");
let route = parseRoute();
let historyRun;
let overviewRun;
let overviewTimer;
let renderPending = false;
let snapshotKey;
let lastHeader = "";
let lastWorkspace = "";
let settingsDirty = false;
let siteRequest = 0;
const media = matchMedia("(prefers-color-scheme: dark)");

function parseRoute() {
  const path = location.pathname.replace(/\/$/, "") || "/";
  const params = new URLSearchParams(location.search);
  const node = /^\/(?:node|instance)\/([1-9]\d*)(\/report)?$/.exec(path);
  if (node && Number.isSafeInteger(Number(node[1]))) {
    const tab = params.get("tab") ?? params.get("focus");
    return { view: node[2] ? "report" : "detail", id: Number(node[1]), tab: ["ping", "traffic"].includes(tab) ? tab : "metrics" };
  }
  if (path === "/compare") return { view: "compare", ids: identifiers(params.get("nodes") ?? "").slice(0, 8) };
  if (path === "/settings" || (path === "/" && params.get("view") === "theme-manage")) return { view: "settings" };
  if (path === "/assets") return { view: "assets" };
  return { view: path === "/" ? "home" : "missing" };
}

function setRoute() {
  route = parseRoute();
  state.custom = null;
  state.rangeDraft = { first: "", last: "" };
  state.rangeOpen = false;
  state.rangeError = "";
  state.report = null;
  state.reportCharts = [];
  state.metric = route.tab === "ping" ? "ping" : "cpu";
  if (route.view === "compare") state.selected = new Set(route.ids);
  if (route.view === "settings") {
    state.settingsDraft = { ...state.config };
    state.settingsMessage = "";
    settingsDirty = false;
  }
  refreshHistory();
  scheduleOverview();
  queueRender();
}

function needsHistory() {
  if (route.view === "compare") return state.nodes.filter((node) => state.selected.has(node.id));
  if (["detail", "report"].includes(route.view)) return state.nodes.filter((node) => route.id === node.id);
  return [];
}
function limit() { return availableHours(state.site?.history_days).at(-1); }

function pool(items, size, work) {
  let next = 0;
  return Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await work(item);
    }
  }));
}

function refreshHistory() {
  historyRun?.abort();
  historyRun = new AbortController();
  const { signal } = historyRun;
  const nodes = needsHistory();
  state.history = new Map();
  state.historyStatus = nodes.length ? "loading" : "idle";
  state.historyError = "";
  let failed = 0;
  let firstError = "";
  const now = Date.now();
  const range = state.custom ?? {};
  const hours = state.hours;
  const max = limit();
  const wantsPing = state.config.ping && (route.tab === "ping" || ["ping", "loss"].includes(state.metric));
  const series = route.view === "report" ? (state.config.ping ? undefined : "metrics") :
    wantsPing ? "ping" : "metrics";
  state.historyWindow = timeWindow(hours, max, range.first, range.last, now);
  void pool(nodes, 3, async (node) => {
    if (signal.aborted) return;
    try {
      const result = await history(node.id, { hours, limit: max, ...range, now, series }, signal);
      if (!signal.aborted) state.history.set(node.id, result);
    } catch (error) {
      if (!signal.aborted) { failed++; firstError ||= error.message; }
    }
  }).then(() => {
    if (signal.aborted) return;
    state.historyStatus = "ready";
    if (failed) state.historyError = `${failed} 台节点读取失败。 ${firstError}`;
    queueRender();
  });
  queueRender();
}

function scheduleOverview() {
  overviewRun?.abort();
  clearTimeout(overviewTimer);
  if (route.view === "home" && !document.hidden && state.config.ping && state.nodes.length > 0) {
    overviewTimer = setTimeout(readOverview, 450);
  }
}
let overviewOffset = 0;
async function readOverview() {
  const controller = new AbortController();
  const { signal } = controller;
  overviewRun = controller;
  const count = state.nodes.length;
  const batch = state.nodes.slice(overviewOffset, overviewOffset + 24);
  overviewOffset = overviewOffset + batch.length >= count ? 0 : overviewOffset + batch.length;
  await pool(batch, 2, async (node) => {
    if (signal.aborted) return;
    try {
      const result = await history(node.id, { hours: 1, limit: limit(), series: "ping" }, signal);
      const probe = result.probes[0];
      if (signal.aborted) return;
      if (!probe) { state.ping.delete(node.id); return; }
      state.ping.set(node.id, { label: probe.label, value: probe.samples.at(-1).rtt, loss: probe.loss });
    } catch {}
  });
  if (signal.aborted) return;
  queueRender();
  overviewTimer = setTimeout(readOverview, state.nodes.length > 24 ? 90_000 : 60_000);
}

function queueRender() {
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => { renderPending = false; render(); });
}

function render() {
  const active = document.activeElement;
  const focusId = active?.id;
  const fieldName = active?.name;
  const anchor = active?.matches("a[data-nav]") ? active.getAttribute("href") : null;
  const focusKey = active?.matches("button, input[type=checkbox]") ?
    ["favorite", "pick", "filter", "action", "choose"].find((key) => active.dataset[key] !== undefined) : null;
  const formId = active?.form?.id;
  const selection = active?.tagName === "TEXTAREA" || active?.type === "search" ? [active.selectionStart, active.selectionEnd] : null;
  const appearance = state.appearance ?? state.config.appearance;
  document.documentElement.dataset.appearance = appearance;
  const navMarkup = header(state, route);
  if (lastHeader !== navMarkup) {
    masthead.innerHTML = navMarkup;
    lastHeader = navMarkup;
  }
  const content = (markup) => {
    if (lastWorkspace === markup) return;
    workspace.innerHTML = markup;
    lastWorkspace = markup;
  };
  workspace.setAttribute("aria-busy", String(!state.ready && !state.connectionError));

  const node = state.nodes.find((entry) => entry.id === route.id);
  const options = availableHours(state.site?.history_days);
  const drawings = [];
  function chart(key, pairs, showNode = false) {
    const series = seriesFor(key, pairs, showNode);
    const id = "chart-" + (drawings.length + 1);
    drawings.push({ id, key, series });
    return chartCard(id, key, series);
  }
  const pairs = needsHistory().filter((entry) => state.history.has(entry.id)).map((entry) => [entry, state.history.get(entry.id)]);
  if (state.site?.public_page === false && !state.site.authed) {
    content('<section class="surface empty"><h1>此状态页需要登录</h1><a href="/admin/" class="primary">打开管理后台</a></section>');
  } else if (route.view === "settings") {
    content(state.site?.authed ? settingsView(state, configFields) :
      '<section class="surface empty"><h1>管理员登录后可编辑设置</h1><a href="/admin/" class="primary">打开管理后台</a></section>');
  } else if (!state.ready) {
    content(state.connectionError ?
      `<section class="surface empty"><p role="alert">${text(state.connectionError)}</p><button data-action="reload">重试</button></section>` :
      '<p class="surface empty">正在读取节点状态…</p>');
  } else if (route.view === "home") {
    content(home(state));
  } else if (route.view === "assets") {
    content(assets(state));
  } else if (route.view === "compare") {
    content(compare(state, options, pairs.length ? chart(state.metric, pairs, true) : ""));
  } else if (route.view === "detail" && node) {
    const keys = route.tab === "traffic" ? ["rx", "tx"] : route.tab === "ping" && state.config.ping ? ["ping", "loss"] : [state.metric];
    const charts = pairs.length ? keys.map((key) => chart(key, pairs)).join("") : "";
    content(detail(node, state, options, charts, route));
  } else if (route.view === "report" && node) {
    content(reportView(node, state, options));
  } else {
    content('<section class="surface empty"><h1>此页面不可用</h1><a href="/" data-nav>返回节点总览</a></section>');
  }

  for (const { id, key, series } of drawings) {
    const element = document.getElementById(id);
    if (!element.querySelector("canvas")) continue;
    const [, unit, high] = metrics[key];
    renderChart(element, { series, unit, high, start: state.historyWindow.first, end: state.historyWindow.last });
  }

  if (active?.isConnected) return;
  const replacement = anchor ? [...document.querySelectorAll("a[data-nav]")].find((link) => link.getAttribute("href") === anchor) :
    focusKey ? [...document.querySelectorAll(`[data-${focusKey}]`)].find((item) => item.dataset[focusKey] === active.dataset[focusKey]) : null;
  const current = replacement ?? (focusId ? document.getElementById(focusId) : fieldName && formId ?
    document.getElementById(formId)?.elements.namedItem(fieldName) : null);
  if (current?.focus) {
    current.focus({ preventScroll: true });
    if (selection) current.setSelectionRange(...selection);
  }
}

function makeReport() {
  const node = state.nodes.find((item) => item.id === route.id);
  const current = state.history.get(route.id);
  if (!node || !current) return;
  state.report = reportData(node, current, state.historyWindow);
  state.reportCharts = ["cpu", "ram", "rx", "ping"].flatMap((key) => {
    const series = seriesFor(key, [[node, current]]);
    if (!series.some((entry) => entry.points.some((point) => Number.isFinite(point.value)))) return [];
    const paper = document.createElement("div");
    paper.className = "print-chart";
    paper.innerHTML = "<canvas></canvas><span data-hover hidden></span>";
    document.body.append(paper);
    try {
      renderChart(paper, { series, unit: metrics[key][1], high: metrics[key][2], start: state.historyWindow.first, end: state.historyWindow.last });
      return [{ label: metrics[key][0] + (key === "ping" ? "（各线路）" : ""), image: paper.querySelector("canvas").toDataURL() }];
    } finally { paper.remove(); }
  });
  queueRender();
}

function download(body, type, extension) {
  const blob = new Blob([body], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `BlackWhite-${route.id}-${new Date().toISOString().slice(0, 10)}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function choose(id) {
  if (state.selected.has(id)) state.selected.delete(id);
  else if (state.selected.size < 8) state.selected.add(id);
  if (route.view === "compare") {
    const query = [...state.selected].join(",");
    window.history.replaceState(null, "", "/compare" + (query ? "?nodes=" + query : ""));
    refreshHistory();
  }
  queueRender();
}

document.addEventListener("click", (event) => {
  const nav = event.target.closest("a[data-nav]");
  if (nav && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    window.history.pushState(null, "", nav.href);
    setRoute();
    window.scrollTo(0, 0);
    return;
  }
  const button = event.target.closest("button");
  if (!button) return;
  const { favorite, pick, filter, action } = button.dataset;
  if (favorite) {
    const id = Number(favorite);
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    localSet("favorites", [...state.favorites].join(","));
    queueRender();
  } else if (pick) choose(Number(pick));
  else if (filter) { state.filter = filter; queueRender(); }
  else if (action === "reload") location.reload();
  else if (action === "refresh-history") refreshHistory();
  else if (action === "clear-range") {
    state.custom = null;
    state.rangeDraft = { first: "", last: "" };
    state.rangeError = "";
    refreshHistory();
  } else if (action === "generate-report") makeReport();
  else if (action === "download-html") download(offlineReport(state.report, state.reportCharts), "text/html;charset=utf-8", "html");
  else if (action === "download-json") download(JSON.stringify(state.report, null, 2), "application/json", "json");
  else if (action === "print-report") print();
  else if (action === "reset-local") {
    state.appearance = null;
    state.layout = null;
    localSet("appearance", null);
    localSet("layout", null);
    state.settingsMessage = "已恢复站点默认显示";
    queueRender();
  }
});
document.addEventListener("input", ({ target, isComposing }) => {
  if (target.id === "search" && !isComposing) { state.search = target.value; queueRender(); }
  if (target.form?.id === "custom-range") state.rangeDraft[target.name] = target.value;
  if (target.form?.id === "theme-settings") {
    state.settingsDraft[target.name] = target.type === "checkbox" ? target.checked : target.value;
    settingsDirty = true;
  }
});
document.addEventListener("change", ({ target }) => {
  if (target.dataset.choose) { choose(Number(target.dataset.choose)); return; }
  if (["appearance", "group", "sort", "layout"].includes(target.id)) {
    state[target.id] = target.value;
    if (["appearance", "layout"].includes(target.id)) localSet(target.id, target.value);
    queueRender();
  }
  if (target.id === "hours") {
    state.hours = Number(target.value);
    state.custom = null;
    state.rangeError = "";
    refreshHistory();
  }
  if (target.id === "metric") {
    state.metric = target.value;
    refreshHistory();
  }
});
document.addEventListener("toggle", ({ target }) => {
  if (target.classList.contains("custom-dates") && target.isConnected) state.rangeOpen = target.open;
}, true);

document.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (event.target.id === "custom-range") {
    const first = new Date(state.rangeDraft.first).getTime();
    const last = new Date(state.rangeDraft.last).getTime();
    if (!Number.isFinite(first) || !Number.isFinite(last) || first >= last || last > Date.now()) {
      state.rangeError = "请选择早于当前时间的有效起止时间。";
      queueRender();
      return;
    }
    if (first < Date.now() - limit() * hour) {
      state.rangeError = "所选开始时间超出了监控中心的保留期。";
      queueRender();
      return;
    }
    state.rangeError = "";
    state.custom = { first, last };
    refreshHistory();
  }
  if (event.target.id === "theme-settings" && !state.saving) {
    try { exchangeRates(state.settingsDraft.exchange_rates); }
    catch (error) { state.settingsMessage = error.message; queueRender(); return; }
    state.saving = true;
    state.settingsMessage = "";
    queueRender();
    try {
      const draft = { ...state.settingsDraft };
      state.config = await saveSettings(draft);
      settingsDirty = Object.keys(draft).some((key) => draft[key] !== state.settingsDraft[key]);
      state.settingsMessage = settingsDirty ? "已保存，仍有未保存的修改" : "设置已保存";
      scheduleOverview();
    } catch (error) { state.settingsMessage = error.message; }
    finally { state.saving = false; queueRender(); }
  }
});

addEventListener("popstate", setRoute);
addEventListener("resize", queueRender);
media.addEventListener("change", queueRender);
document.addEventListener("visibilitychange", () => {
  scheduleOverview();
  if (!document.hidden) void readSite();
});

async function readSite() {
  const request = ++siteRequest;
  const [metadata, config] = await Promise.allSettled([site(), settings()]);
  if (request !== siteRequest) return;
  if (metadata.status === "fulfilled") state.site = metadata.value;
  if (config.status === "fulfilled") {
    state.config = config.value;
    if (route.view === "settings" && !state.saving && !settingsDirty) state.settingsDraft = { ...state.config };
  }
  if (!availableHours(state.site?.history_days).includes(state.hours)) state.hours = availableHours(state.site?.history_days)[0];
  if (!state.config.ping && ["ping", "loss"].includes(state.metric)) state.metric = "cpu";
  if (state.ready && state.historyStatus === "idle") refreshHistory();
  queueRender();
}

void readSite();
setRoute();
subscribeSnapshots({
  update(snapshot) {
    const key = snapshot.admin + ":" + snapshot.nodes.map((node) => node.id).join(",");
    const changed = key !== snapshotKey;
    if (snapshotKey && state.admin !== snapshot.admin) void readSite();
    if (state.admin && !snapshot.admin) {
      state.report = null;
      state.reportCharts = [];
      if (state.site) state.site = { ...state.site, authed: false };
    }
    snapshotKey = key;
    state.ready = true;
    state.nodes = snapshot.nodes;
    state.admin = snapshot.admin;
    state.connectionError = "";
    if (changed) {
      state.ping = new Map([...state.ping].filter(([id]) => snapshot.nodes.some((node) => node.id === id)));
      if (needsHistory().length) refreshHistory();
      scheduleOverview();
    }
    queueRender();
  },
  error(error) {
    state.connection = "error";
    state.connectionError = error.message;
    if (error.status === 401 || error.status === 403) {
      state.nodes = [];
      state.admin = false;
      state.ready = false;
      state.ping.clear();
      state.report = null;
      state.reportCharts = [];
      snapshotKey = undefined;
      refreshHistory();
      void readSite();
    }
    queueRender();
  },
  connected(mode) { state.connection = mode; },
});
