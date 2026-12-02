export const hour = 3_600_000;
export const day = 24 * hour;
export const finite = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const word = (value) => typeof value === "string" ? value : "";

export function normalizeSnapshot(body) {
  if (!Array.isArray(body?.nodes)) throw new Error("节点响应格式有误");
  const admin = body.admin === true;
  const nodes = new Map();
  for (const row of body.nodes) {
    if (!Number.isSafeInteger(row?.id) || row.id <= 0 || (!admin && row.public !== true)) continue;
    const metrics = row.online === true ? row.metrics : null;
    const load = Array.isArray(metrics?.load) ? metrics.load.map(finite) : [];
    const live = metrics && finite(metrics.cpu) !== null && metrics.cpu <= 100 ? {
      cpu: metrics.cpu, ram: finite(metrics.mem_used), swap: finite(metrics.swap_used),
      disk: finite(metrics.disk_used), rx: finite(metrics.net_rx), tx: finite(metrics.net_tx),
      tcp: finite(metrics.tcp), udp: finite(metrics.udp), uptime: finite(metrics.uptime),
      procs: finite(metrics.procs), load,
    } : null;
    const rx = finite(row.month_rx);
    const tx = finite(row.month_tx);
    let quotaUsed = finite(row.month_used);
    if (quotaUsed === null && rx !== null && tx !== null) {
      quotaUsed = ({ up: tx, down: rx, max: Math.max(rx, tx) })[row.traffic_mode] ?? rx + tx;
    }
    nodes.set(row.id, {
      id: row.id, name: word(row.name) || `节点 ${row.id}`, group: word(row.group), country: word(row.country),
      sort: Number.isFinite(row.sort) ? row.sort : 0, public: row.public === true, online: row.online === true,
      lastSeen: (finite(row.last_seen) ?? 0) * 1000, live,
      cpuName: word(row.cpu_name), cores: finite(row.cpu_cores), arch: word(row.arch), virt: word(row.virt),
      os: word(row.os), kernel: word(row.kernel), version: word(row.agent_version),
      mem: finite(row.mem_total), swap: finite(row.swap_total), disk: finite(row.disk_total),
      totalRx: finite(row.total_rx), totalTx: finite(row.total_tx), dayRx: finite(row.day_rx), dayTx: finite(row.day_tx),
      monthRx: rx, monthTx: tx, cycleStart: word(row.month_start), resetDay: finite(row.traffic_reset_day),
      quota: finite(row.traffic_limit), quotaUsed, base: row.traffic_base === 1000 ? 1000 : 1024,
      price: finite(row.price), currency: word(row.currency), billing: word(row.billing_cycle),
      expiresAt: word(row.expires_at), expiresIn: Number.isInteger(row.expires_in) ? row.expires_in : null,
      note: word(row.public_remark),
      ...(admin ? {
        remark: word(row.remark),
        addresses: Array.isArray(row.addresses) ?
          row.addresses.map((entry) => word(entry?.address)).filter(Boolean) :
          [word(row.ipv4), word(row.ipv6)].filter(Boolean),
      } : {}),
    });
  }
  return { admin, nodes: [...nodes.values()].sort((a, b) => a.sort - b.sort || a.id - b.id) };
}

export const availableHours = (days) => {
  const longest = Math.min(365, Number.isInteger(days) && days > 0 ? days : 7) * 24;
  return [...[1, 6, 24, 168, 720, 2160].filter((value) => value * 1.25 <= longest), longest];
};

export function timeWindow(hours, limit, start, end, now = Date.now()) {
  const first = Math.max(now - limit * hour, start ?? now - hours * hour);
  const last = Math.min(now, end ?? now);
  return { first, last, hours: Math.max(1, Math.min(limit, Math.ceil((now - first) / hour))) };
}

export function normalizeHistory(body, window) {
  if (!Array.isArray(body?.metrics) || !Array.isArray(body.ping)) throw new Error("历史响应格式有误");
  const step = Number.isSafeInteger(body.step) && body.step > 0 ? body.step : 60;
  const allMetrics = new Map();
  for (const row of body.metrics) {
    const time = finite(row?.ts) * 1000;
    if (!time || time < window.first || time >= window.last) continue;
    allMetrics.set(time, {
      time, cpu: finite(row.cpu), cpuPeak: finite(row.cpu_max), ram: finite(row.mem_used),
      disk: finite(row.disk_used), swap: finite(row.swap_used), rx: finite(row.net_rx), tx: finite(row.net_tx),
      rxPeak: finite(row.net_rx_max), txPeak: finite(row.net_tx_max),
      tcp: finite(row.tcp), udp: finite(row.udp), procs: finite(row.procs),
      seconds: Math.min(step, (window.last - time) / 1000, (finite(row.minutes) ?? 0) * 60),
    });
  }
  const probes = new Map();
  for (const row of body.ping) {
    const time = finite(row?.ts) * 1000;
    if (!time || !Number.isSafeInteger(row.task_id) || row.task_id <= 0 || time < window.first || time >= window.last) continue;
    const id = row.task_id;
    if (!probes.has(id)) probes.set(id, { id, label: word(body.probes?.[id]) || `任务 ${id}`, samples: new Map() });
    const rtt = finite(row.latency);
    const loss = rtt === null ? 100 : Math.min(100, finite(row.loss) ?? 0);
    probes.get(id).samples.set(time, { time, rtt, loss });
  }
  return {
    step,
    metrics: [...allMetrics.values()].sort((a, b) => a.time - b.time),
    probes: [...probes.values()].map(({ id, label, samples }) => ({
      id, label, samples: [...samples.values()].sort((a, b) => a.time - b.time),
      loss: window.whole ? Math.min(100, finite(body.loss?.[id]) ?? 0) : null,
    })),
  };
}

export function trafficHistory(history) {
  const buckets = history.metrics.filter((entry) => entry.seconds > 0 && entry.rx !== null && entry.tx !== null);
  return buckets.reduce((out, row) => ({
    rx: out.rx + row.rx * row.seconds,
    tx: out.tx + row.tx * row.seconds,
    seconds: out.seconds + row.seconds,
  }), { rx: 0, tx: 0, seconds: 0 });
}

export const percent = (value, capacity) => finite(value) !== null && capacity > 0 ? 100 * value / capacity : null;
const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
export const decimal = (value) => Number.isFinite(value) ? number.format(value) : "—";
export function bytes(value, base = 1024) {
  if (finite(value) === null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let unit = 0;
  while (value >= base && unit < units.length - 1) { value /= base; unit++; }
  return `${decimal(value)} ${units[unit]}`;
}
export const speed = (value) => finite(value) === null ? "—" : bytes(value) + "/s";
export const pct = (value) => Number.isFinite(value) ? decimal(value) + "%" : "—";
export const date = (value) => value ? new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" }).format(value) : "—";
export const sum = (values) => {
  const known = values.filter((value) => value !== null && value !== undefined);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
};
export function uptime(seconds) {
  if (finite(seconds) === null) return "—";
  if (seconds >= 86400) return `${Math.floor(seconds / 86400)} 天 ${Math.floor(seconds / 3600) % 24} 小时`;
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds / 60) % 60} 分`;
}

export function exchangeRates(text) {
  const incoming = JSON.parse(text.trim() || "{}");
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) throw new Error("汇率需要 JSON 对象");
  const rates = { CNY: 1 };
  for (const [key, value] of Object.entries(incoming)) {
    if (!/^[A-Z]{3}$/.test(key) || !Number.isFinite(value) || value <= 0 || (key === "CNY" && value !== 1)) {
      throw new Error("汇率须使用三字母币种及大于零的数字，CNY 固定为 1");
    }
    rates[key] = value;
  }
  return rates;
}
const cycles = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12, biennial: 24, triennial: 36 };
export const billingMonths = (billing) => billing === "once" ? 0 : (cycles[billing] ?? Number(/^(\d+)m$/.exec(billing)?.[1])) || null;
export const nodeStatus = (node) => node.online ? (node.live ? "在线" : "等待上报") : (node.lastSeen ? "离线" : "从未上报");
export const statusTone = (node) => node.online ? (node.live ? "up" : "pending") : (node.lastSeen ? "down" : "pending");
export const text = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
