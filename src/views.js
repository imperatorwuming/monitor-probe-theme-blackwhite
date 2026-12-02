import { bytes, speed, pct, decimal, percent, sum, date, text, nodeStatus, statusTone, billingMonths, uptime, exchangeRates, trafficHistory } from "./data.js";
import { legend } from "./chart.js";
import { reportContent } from "./report.js";

const escape = text;
const href = (id) => `/node/${id}`;
const dot = (node) => `<span aria-hidden="true" class="status-dot" data-tone="${statusTone(node)}"></span>`;
const link = (path, label, className = "") => `<a href="${path}" data-nav class="${className}">${escape(label)}</a>`;
const option = (value, label, active) => `<option value="${escape(value)}"${value === active ? " selected" : ""}>${escape(label)}</option>`;
const money = (value, currency) => value === null ? "—" : `${decimal(value)} ${currency || "—"}`;
const name = (node) => link(href(node.id), node.name, "node-name");
const scope = (node) => [node.country, node.group, node.os].filter(Boolean).join(" / ") || "未分组";
const status = (node) => `<span class="node-status" data-tone="${statusTone(node)}">${dot(node)}${nodeStatus(node)}</span>`;
const regions = new Intl.DisplayNames(["zh-CN"], { type: "region", fallback: "code" });
function region(code) {
  return /^[A-Z]{2}$/.test(code) ? regions.of(code) : code;
}
const expiry = (node) => !node.expiresAt ? "—" : node.expiresIn === null ? node.expiresAt :
  node.expiresIn < 0 ? `逾期 ${-node.expiresIn} 天` : node.expiresIn === 0 ? "今天到期" : `剩余 ${node.expiresIn} 天`;

function quota(node) {
  if (node.quota === 0) return `<span>${bytes(node.quotaUsed, node.base)} <small>/ 无限制</small></span>`;
  return `<span>${bytes(node.quotaUsed, node.base)} <small>/ ${bytes(node.quota, node.base)}</small></span>`;
}
function bar(label, value, ratio, tone = "") {
  const visible = Number.isFinite(ratio);
  return `<div class="meter" data-tone="${tone}"><div><span>${label}</span><b>${escape(value)}</b></div><div class="track">
    ${visible ? `<span style="width:${Math.max(0, Math.min(100, ratio))}%"></span>` : ""}</div></div>`;
}
function resourceRows(node) {
  const cpu = node.live?.cpu;
  const ram = percent(node.live?.ram, node.mem);
  const disk = percent(node.live?.disk, node.disk);
  return `${bar("CPU", pct(cpu), cpu)}${bar("内存", pct(ram), ram)}${bar("磁盘", pct(disk), disk)}`;
}
function rowActions(node, state) {
  const saved = state.favorites.has(node.id);
  const added = state.selected.has(node.id);
  return `<div class="row-actions">
    <button type="button" class="small icon" data-favorite="${node.id}" aria-pressed="${saved}" aria-label="${escape(`收藏 ${node.name}`)}" title="收藏">${saved ? "★" : "☆"}</button>
    <button type="button" class="small icon" data-pick="${node.id}" aria-pressed="${added}" aria-label="${escape(`比较 ${node.name}`)}" title="加入比较">${added ? "✓" : "+"}</button>
  </div>`;
}

export function header(state, route) {
  const title = typeof state.site?.site_name === "string" ? state.site.site_name : "";
  const mode = state.appearance ?? state.config.appearance;
  return `<div class="masthead-inner">
    <a href="/" data-nav class="brand" aria-label="BlackWhite 首页">
      <span class="brand-mark" aria-hidden="true"></span><strong>BlackWhite</strong>
    </a>
    <nav aria-label="主导航">
      <a href="/" data-nav ${route.view === "home" ? 'aria-current="page"' : ""}>总览</a>
      <a href="/compare${state.selected.size ? "?nodes=" + [...state.selected].join(",") : ""}" data-nav ${route.view === "compare" ? 'aria-current="page"' : ""}>节点对比</a>
      <a href="/assets" data-nav ${route.view === "assets" ? 'aria-current="page"' : ""}>资产</a>
    </nav>
    <div class="masthead-actions">
      ${title && title !== "BlackWhite" ? `<span class="site-label" title="${escape(title)}">${escape(title)}</span>` : ""}
      <label class="visually-hidden" for="appearance">配色</label><select id="appearance" class="subtle">
        ${[["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]].map(([v, l]) => option(v, l, mode)).join("")}
      </select>
      ${state.site?.authed ? link("/settings", "主题设置", "top-admin") : '<a class="top-admin" href="/admin/">后台</a>'}
    </div>
  </div>`;
}

function amount(label, value, detail = "") {
  return `<div class="stat"><span>${escape(label)}</span><strong>${escape(value)}</strong>${detail ? `<small>${escape(detail)}</small>` : ""}</div>`;
}
function fleetStats(nodes) {
  const online = nodes.filter((node) => node.online).length;
  const lastSeen = nodes.filter((node) => node.lastSeen).length;
  const today = sum(nodes.flatMap((node) => [node.dayRx, node.dayTx]));
  const measured = nodes.filter((node) => node.quota > 0 && node.quotaUsed !== null);
  const quotaMax = sum(measured.map((node) => node.quota));
  const quotaUsed = sum(measured.map((node) => node.quotaUsed));
  return `<div class="fleet-stats">
    ${amount("在线节点", `${online} / ${nodes.length}`, `${lastSeen} 台有上报记录`)}
    ${amount("实时带宽", speed(sum(nodes.flatMap((node) => [node.live?.rx, node.live?.tx]))), "上下行合计")}
    ${amount("今日流量", bytes(today), "按监控中心的自然日")}
    ${amount("已用配额", quotaMax > 0 ? pct(100 * quotaUsed / quotaMax) : "—", quotaMax > 0 ? `${bytes(quotaUsed)} / ${bytes(quotaMax)}` : "暂无限额数据")}
  </div>`;
}
function matches(node, search) {
  const query = [node.name, node.group, node.country, region(node.country), node.os, node.note, node.id, ...(node.addresses ?? [])].join(" ").toLowerCase();
  const groups = search.toLowerCase().split(/[,，\n]+/).map((part) => part.trim()).filter(Boolean);
  return groups.length === 0 || groups.some((group) => group.split(/\s+/).every((term) => query.includes(term)));
}

function visibleNodes(state) {
  const selected = state.nodes.filter((node) =>
    matches(node, state.search) && (!state.config.groups || !state.group || node.group === state.group) &&
    (state.filter === "all" || (state.filter === "online" && node.online) || (state.filter === "offline" && !node.online) ||
      (state.filter === "favorites" && state.favorites.has(node.id)) || (state.filter === "expiry" && node.expiresIn !== null && node.expiresIn <= 30)));
  return selected.sort((a, b) => {
    if (state.sort === "name") return a.name.localeCompare(b.name, "zh-CN");
    if (state.sort === "cpu") return (b.live?.cpu ?? -1) - (a.live?.cpu ?? -1);
    if (state.sort === "expiry") return (a.expiresIn ?? Infinity) - (b.expiresIn ?? Infinity) || a.sort - b.sort;
    return a.sort - b.sort;
  });
}

function row(node, state) {
  const cpu = pct(node.live?.cpu);
  const ram = pct(percent(node.live?.ram, node.mem));
  return `<tr><th scope="row"><span class="row-title">${dot(node)}${name(node)}</span><small>${escape(scope(node))}</small></th><td>${status(node)}</td><td>${cpu}</td><td>${ram}</td><td>${speed(node.live?.tx)} ↑<br>${speed(node.live?.rx)} ↓</td><td>${quota(node)}</td><td>${escape(expiry(node))}</td><td>${rowActions(node, state)}</td></tr>`;
}
function table(headings, body) {
  return `<div class="table-scroll"><table><thead><tr>${headings.map((label) => `<th scope="col">${escape(label)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function card(node, state) {
  const quotaPct = node.quota > 0 ? percent(node.quotaUsed, node.quota) : null;
  const latency = state.config.ping ? state.ping.get(node.id) : null;
  return `<article class="surface node-card" data-node="${node.id}">
    <header><div><div class="node-subtitle">${escape(scope(node))}</div>${name(node)}</div>${rowActions(node, state)}</header>
    <div class="node-facts">${status(node)}${node.online && node.live ? `<span>${uptime(node.live.uptime)}</span>` : ""}</div>
    ${node.note ? `<p class="node-note" title="${escape(node.note)}">${escape(node.note)}</p>` : ""}
    <div class="resource-meters">${resourceRows(node)}</div>
    <div class="node-network"><span><i>↑</i> ${speed(node.live?.tx)}</span><span><i>↓</i> ${speed(node.live?.rx)}</span><span>TCP ${decimal(node.live?.tcp)}</span></div>
    <div class="quota-row">${bar("周期流量", `${bytes(node.quotaUsed, node.base)} / ${node.quota === 0 ? "不限" : bytes(node.quota, node.base)}`, quotaPct, quotaPct > 80 ? "warn" : "")}</div>
    ${latency ? `<a data-nav class="ping-summary" href="${href(node.id)}?tab=ping"><span>${escape(latency.label)}</span><b>${latency.value === null ? "—" : decimal(latency.value) + " ms"} · ${pct(latency.loss)}</b></a>` : ""}
    <footer><span>${escape(expiry(node))}</span><span>${escape(money(node.price, node.currency))}</span></footer>
  </article>`;
}

export function home(state) {
  const nodes = visibleNodes(state);
  const groups = [...new Set(state.nodes.map((node) => node.group).filter(Boolean))];
  const layout = state.layout ?? state.config.layout;
  const stats = state.config.overview ? fleetStats(state.nodes) : "";
  return `<section class="home-intro"><div><h1>节点总览</h1><p>服务器资源、网络与续费状态</p></div>
      <div class="connection" data-connection="${state.connection}"><i></i>${{ live: "实时推送", poll: "定时更新", pending: "正在连接", error: "连接中断" }[state.connection]}</div></section>
    ${stats}
    <section class="toolbar" aria-label="筛选节点">
      <input type="search" id="search" aria-label="搜索节点" placeholder="搜索节点、地区或分组" value="${escape(state.search)}" />
      <div class="quick-filters" role="group" aria-label="状态筛选">${[["all", "全部"], ["online", "在线"], ["offline", "离线"], ["favorites", "收藏"], ["expiry", "即将到期"]].map(([key, label]) =>
        `<button type="button" data-filter="${key}" aria-pressed="${key === state.filter}">${label}</button>`).join("")}</div>
      <div class="toolbar-selects">
        ${state.config.groups && groups.length ? `<select id="group" aria-label="节点分组">${option("", "全部分组", state.group)}${groups.map((group) => option(group, group, state.group)).join("")}</select>` : ""}
        <select id="sort" aria-label="排序">${[["sort", "默认排序"], ["name", "按名称"], ["cpu", "按 CPU"], ["expiry", "按到期"]].map(([k, l]) => option(k, l, state.sort)).join("")}</select>
        <select id="layout" aria-label="节点布局">${[["cards", "标准卡片"], ["compact", "紧凑卡片"], ["table", "列表"]].map(([v, l]) => option(v, l, layout)).join("")}</select>
      </div>
    </section>
    <div class="view-summary"><span>显示 ${nodes.length} 台节点</span>${state.selected.size ? link("/compare?nodes=" + [...state.selected].join(","), `比较 ${state.selected.size} 台节点 →`, "primary small") : ""}</div>
    ${nodes.length ? (layout === "table" ?
      `<div class="surface">${table(["节点", "状态", "CPU", "内存", "网速", "周期流量", "到期", "操作"], nodes.map((node) => row(node, state)).join(""))}</div>` :
      `<div class="node-grid" data-layout="${layout}">${nodes.map((node) => card(node, state)).join("")}</div>`) :
      '<p class="surface empty">没有符合条件的节点。</p>'}`;
}

export function assets(state) {
  let rates;
  try { rates = exchangeRates(state.config.exchange_rates); } catch { rates = { CNY: 1 }; }
  const assets = state.nodes.map((node) => {
    const months = billingMonths(node.billing);
    const rate = rates[node.currency];
    const cost = node.price !== null && rate && months > 0 ? node.price * rate / months : null;
    return { node, cost };
  });
  const monthly = sum(assets.map((item) => item.cost));
  return `${link("/", "← 返回节点总览", "back")}
    <div class="home-intro"><div><h1>资产与续费</h1><p>按节点查看账单、到期与周期配额</p></div></div>
    <div class="fleet-stats">
      ${amount("周期费用月均", monthly === null ? "—" : "¥ " + decimal(monthly), `${assets.filter((item) => item.cost !== null).length} 台参与折算`)}
      ${amount("预计年化费用", monthly === null ? "—" : "¥ " + decimal(monthly * 12), "基于已配置的价格和汇率")}
      ${amount("30 天内到期", decimal(assets.filter(({ node }) => node.expiresIn !== null && node.expiresIn >= 0 && node.expiresIn <= 30).length))}
      ${amount("已到期", decimal(assets.filter(({ node }) => node.expiresIn < 0).length))}
    </div>
    <div class="surface asset-table">
      ${table(["节点", "原始价格", "周期", "月均人民币", "到期", "已用配额"], assets.map(({ node, cost }) =>
        `<tr><th scope="row">${name(node)}</th><td>${escape(money(node.price, node.currency))}</td><td>${escape(node.billing || "—")}</td><td>${cost === null ? "—" : "¥ " + decimal(cost)}</td><td>${escape(expiry(node))}</td><td>${quota(node)}</td></tr>`).join(""))}
    </div>`;
}

export const metrics = {
  cpu: ["CPU", "%", 100], ram: ["内存", "%", 100], disk: ["磁盘", "%", 100],
  swap: ["交换分区", "%", 100], rx: ["下载速率", " KB/s"], tx: ["上传速率", " KB/s"],
  tcp: ["TCP 连接", ""], udp: ["UDP 套接字", ""], procs: ["进程数", ""],
  ping: ["延迟", " ms"], loss: ["丢包", "%", 100],
};
export function valueFor(point, key, node) {
  if (key === "ram") return percent(point.ram, node.mem);
  if (key === "disk") return percent(point.disk, node.disk);
  if (key === "swap") return percent(point.swap, node.swap);
  if (key === "rx" || key === "tx") return point[key] === null ? null : point[key] / 1024;
  return point[key];
}

export function seriesFor(key, pairs, showNode = false) {
  return pairs.flatMap(([node, history]) => {
    if (key === "ping" || key === "loss") return history.probes.map((probe) => ({
      label: showNode ? `${node.name} / ${probe.label}` : probe.label, step: history.step,
      points: probe.samples.map((sample) => ({ time: sample.time, value: key === "ping" ? sample.rtt : sample.loss })),
    }));
    return [{
      label: showNode ? node.name : metrics[key][0], step: history.step,
      points: history.metrics.map((point) => ({ time: point.time, value: valueFor(point, key, node) })),
    }];
  });
}

export function chartCard(id, key, series) {
  const counts = series.reduce((count, item) => count + item.points.filter((point) => Number.isFinite(point.value)).length, 0);
  return `<section class="surface chart-card" id="${id}"><header><h2>${metrics[key][0]}</h2><small>${counts ? counts + " 个返回点" : ""}</small></header>
    ${counts ? `<canvas aria-label="${metrics[key][0]}趋势" role="img"></canvas><p data-hover hidden class="chart-tooltip"></p>
      <div class="legend">${legend(series).map(({ label, color }) => `<span style="--legend:${color}">${escape(label)}</span>`).join("")}</div>` : '<p class="empty">此时间范围无可用记录。</p>'}
  </section>`;
}

export function rangeControls(state, options, showMetrics = true) {
  return `<section class="range-toolbar" aria-label="历史查询">
    <label>时间范围<select id="hours">${options.map((value) => option(value, value < 24 ? `${value} 小时` : `${value / 24} 天`, state.hours)).join("")}</select></label>
    ${showMetrics ? `<label>指标<select id="metric">${Object.entries(metrics)
      .filter(([key]) => state.config.ping || !["ping", "loss"].includes(key))
      .map(([key, [label]]) => option(key, label, state.metric)).join("")}</select></label>` : ""}
    <button data-action="refresh-history" type="button">刷新</button>
    <details class="custom-dates"${state.custom || state.rangeOpen ? " open" : ""}><summary>自定义</summary>
      <form id="custom-range">
        <label>开始<input required name="first" type="datetime-local" value="${escape(state.rangeDraft.first)}"></label>
        <label>结束<input required name="last" type="datetime-local" value="${escape(state.rangeDraft.last)}"></label>
        <button type="submit">查询</button>${state.custom ? '<button type="button" data-action="clear-range">清除</button>' : ""}
      </form>
    </details>
    ${state.rangeError ? `<p class="notice" role="alert">${escape(state.rangeError)}</p>` : ""}
  </section>`;
}

export function detail(node, state, options, chart, route) {
  const cycle = node.cycleStart ? `周期起始 ${node.cycleStart} · 重置日 ${node.resetDay ?? "—"}` : "";
  const quick = `<div class="fleet-stats">
    ${amount("CPU", pct(node.live?.cpu), `${decimal(node.cores)} 核`)}
    ${amount("内存", `${bytes(node.live?.ram)} / ${bytes(node.mem)}`)}
    ${amount("磁盘", `${bytes(node.live?.disk)} / ${bytes(node.disk)}`)}
    ${amount("运行时间", uptime(node.live?.uptime), node.lastSeen ? `最后上报 ${date(node.lastSeen)}` : "")}</div>`;
  const details = [
    ["操作系统", node.os], ["架构 / 内核", [node.arch, node.kernel].filter(Boolean).join(" / ")],
    ["CPU 型号", node.cpuName], ["虚拟化", node.virt], ["Agent", node.version],
    ["周期流量", `${bytes(node.quotaUsed, node.base)} / ${node.quota === 0 ? "不限" : bytes(node.quota, node.base)}`],
    ["累计上传 / 下载", `${bytes(node.totalTx)} / ${bytes(node.totalRx)}`], ["续费价格", money(node.price, node.currency)],
    ["到期", expiry(node)], ["备注", node.note],
    ...(state.admin ? [["地址", node.addresses?.join(" / ")], ["管理备注", node.remark]] : []),
  ];
  const record = state.history.get(node.id);
  const traffic = record ? trafficHistory(record) : null;
  const usage = traffic?.seconds ? `历史流量估算 · 上传 ${bytes(traffic.tx)} / 下载 ${bytes(traffic.rx)}` : "历史流量估算 · 暂无流量样本";
  return `${link("/", "← 返回节点总览", "back")}
    <div class="home-intro"><div><h1>${escape(node.name)}</h1><p>${escape(scope(node))} ${status(node)}</p></div>
      <div class="view-actions">${link(href(node.id) + "/report", "节点报告", "primary")}${rowActions(node, state)}</div>
    </div>
    ${quick}
    <nav class="detail-tabs" aria-label="节点详情">
      <a href="${href(node.id)}" data-nav ${route.tab === "metrics" ? 'aria-current="page"' : ""}>资源趋势</a>
      ${state.config.ping ? `<a href="${href(node.id)}?tab=ping" data-nav ${route.tab === "ping" ? 'aria-current="page"' : ""}>延迟与丢包</a>` : ""}
      <a href="${href(node.id)}?tab=traffic" data-nav ${route.tab === "traffic" ? 'aria-current="page"' : ""}>流量</a>
    </nav>
    ${rangeControls(state, options, route.tab === "metrics")}
    ${state.historyStatus === "loading" ? '<p class="surface empty" role="status">正在读取历史…</p>' : ""}
    ${state.historyError ? `<p class="notice" role="alert">${escape(state.historyError)}</p>` : ""}
    ${route.tab === "traffic" ? `<p class="notice">${escape(usage)}</p>` : ""}
    ${chart}
    <section class="surface details"><header><h2>节点资料</h2><small>${escape(cycle)}</small></header><dl>
      ${details.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value || "—")}</dd></div>`).join("")}</dl></section>`;
}

export function compare(state, options, chart) {
  const chosen = state.nodes.filter((node) => state.selected.has(node.id));
  return `${link("/", "← 返回节点总览", "back")}
    <div class="home-intro"><div><h1>节点对比</h1><p>选择最多 8 台节点，比较同一时间范围内的指标。</p></div></div>
    <fieldset class="surface compare-choices"><legend>对比节点</legend>
      ${state.nodes.map((node) => `<label><input type="checkbox" data-choose="${node.id}" ${state.selected.has(node.id) ? "checked" : ""} ${state.selected.size >= 8 && !state.selected.has(node.id) ? "disabled" : ""}> ${escape(node.name)}</label>`).join("")}
    </fieldset>
    ${rangeControls(state, options)}
    ${state.historyStatus === "loading" ? '<p class="surface empty" role="status">正在读取历史…</p>' : ""}
    ${state.historyError ? `<p class="notice" role="alert">${escape(state.historyError)}</p>` : ""}
    ${chosen.length ? chart : '<p class="surface empty">先从上方选择节点。</p>'}`;
}

export function settingsView(state, fields) {
  const fieldRow = (field) => {
    const key = field.key;
    const value = state.settingsDraft[key];
    const control = field.type === "select" ?
      `<select id="setting-${key}" name="${key}">${field.options.map((item) => option(item.value, item.label, value)).join("")}</select>` :
      field.type === "boolean" ? `<input id="setting-${key}" name="${key}" type="checkbox" ${value ? "checked" : ""}>` :
        `<textarea id="setting-${key}" name="${key}" rows="3" maxlength="8192" placeholder='{"USD":7.2,"EUR":7.8}'>${escape(value)}</textarea>`;
    return `<div class="setting-row"><label for="setting-${key}">${escape(field.label)}</label>${control}</div>`;
  };
  return `${link("/", "← 返回节点总览", "back")}
    <div class="home-intro"><div><h1>BlackWhite 主题设置</h1><p>设置保存到监控中心，并应用于访客页面。</p></div></div>
    <form class="surface settings-form" id="theme-settings">
      ${fields.map(fieldRow).join("")}
      <div class="view-actions"><button type="submit" class="primary" ${state.saving ? "disabled" : ""}>${state.saving ? "正在保存…" : "保存设置"}</button>
        <button type="button" data-action="reset-local">清除本机显示偏好</button></div>
      ${state.settingsMessage ? `<p class="notice" role="status">${escape(state.settingsMessage)}</p>` : ""}
    </form>`;
}

export function reportView(node, state, options) {
  return `${link(href(node.id), "← 返回节点详情", "back")}
    <div class="home-intro"><div><h1>节点报告</h1><p>${escape(node.name)}</p></div></div>
    ${rangeControls(state, options, false)}
    <div class="view-actions report-actions">
      <button type="button" class="primary" data-action="generate-report" ${state.historyStatus === "loading" || !state.history.has(node.id) ? "disabled" : ""}>生成报告</button>
      ${state.report ? `<button type="button" data-action="download-html">下载 HTML</button><button type="button" data-action="download-json">下载 JSON</button><button type="button" data-action="print-report">打印 / PDF</button>` : ""}
    </div>
    ${state.historyError ? `<p class="notice" role="alert">${escape(state.historyError)}</p>` : ""}
    ${state.report ? `<article id="report-paper" class="surface report-paper">${reportContent(state.report, state.reportCharts)}</article>` : '<p class="surface empty">选择时间范围后生成资源、延迟和流量报告。</p>'}`;
}
