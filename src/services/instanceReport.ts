import { projectEvidence } from "@/utils/instanceReport/privacy";
import { projectFullResult } from "@/utils/instanceReport/fullResults";
import type { NetworkEvidence, ReportFullResult } from "@/utils/instanceReport/model";
import { ApiRequestError, getHistory } from "./api";
import { monitorLoadRecord, monitorPingRecords } from "./monitor";
import { METRIC_FIELDS, timestamp, validateReportRange, throwIfReportAborted } from "@/utils/instanceReport/model";
import type { ReportInput, ReportMetric, ReportNode, ReportPing, ReportRange, ReportSource } from "@/utils/instanceReport/model";
import { redactReport } from "@/utils/instanceReport/privacy";
import type { LoadRecord, NodeInfo, NodeMetrics, PingRecord, PingTask } from "@/types/monitorModel";
import { monitorNodeId } from "../../network-observatory/shared-identity.mjs";

const INPUT_LIMIT = 128 * 1024 * 1024;
const check = throwIfReportAborted;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

function sourceError(id: string, name: string, error: unknown): ReportSource {
  const restricted = (error instanceof ApiRequestError || error instanceof ReportHttpError)
    && [401, 403].includes(error.status);
  return {
    id, name, state: restricted ? "forbidden" : "failed",
    detail: restricted ? "当前用户无权限读取。" : "查询失败。可重新生成报告重试。",
  };
}

export function reportNode(meta: NodeInfo, current?: NodeMetrics): ReportNode {
  const show = (v: unknown) => (v == null || v === "" ? "未知" : String(v));
  const observed = current != null && Number.isFinite(current.updatedAt) && current.updatedAt > 0;
  return {
    uuid: meta.uuid,
    name: meta.name || meta.uuid,
    memory: meta.mem_total,
    swap: meta.swap_total,
    disk: meta.disk_total,
    cores: meta.cpu_cores,
    ip: [meta.ipv4, meta.ipv6].filter(Boolean),
    trafficLimit: meta.traffic_limit,
    trafficRule: meta.traffic_limit_type,
    fields: [
      ["厂商", show(meta.provider)],
      ["地区", show(meta.region)],
      ["分组", show(meta.group)],
      ["用途", show(meta.business_role)],
      ["CPU", show(meta.cpu_name)],
      ["核心", meta.cpu_cores > 0 ? String(meta.cpu_cores) : "未知"],
      ["架构", show(meta.arch)],
      ["虚拟化", show(meta.virtualization)],
      ["系统", show(meta.os)],
      ["节点 ID", show(monitorNodeId(meta.uuid))],
      ["内核", show(meta.kernel_version)],
      ["Agent", show(meta.version)],
      ["标签", show(meta.tags)],
      [
        "续费配置",
        meta.price > 0
          ? `${meta.currency || "币种未知"} ${meta.price} / ${meta.billing_cycle || "周期未知"}`
          : "未配置价格",
      ],
      ["到期", show(meta.expired_at)],
      ["公开备注", show(meta.public_remark)],
    ],
    snapshot: {
      online: current?.online ?? null,
      uptime: observed && current.liveAvailable !== false && Number.isFinite(current.uptime) && current.uptime >= 0 ? current.uptime : null,
      updatedAt: observed ? current.updatedAt : null,
      trafficUp: current?.monthUp ?? null,
      trafficDown: current?.monthDown ?? null,
    },
  };
}

export function normalizeReportPings(
  records: PingRecord[],
  tasks: PingTask[],
  range: ReportRange,
): ReportPing[] {
  const byId = new Map<number, ReportPing>();
  for (const task of tasks)
    byId.set(task.id, {
      id: task.id,
      name: task.name || `历史任务 #${task.id}`,
      protocol: task.type,
      target: task.target || "",
      interval: task.interval,
      points: [],
    });
  const dedup = new Map<string, PingRecord>();
  for (const r of records) {
    const t = timestamp(r.time);
    if (t >= range.start && t < range.end) dedup.set(`${r.task_id}:${t}`, r);
  }
  for (const r of dedup.values()) {
    const task = byId.get(r.task_id) ?? {
      id: r.task_id,
      name: `历史任务 #${r.task_id}`,
      protocol: "未知",
      target: "",
      interval: 0,
      points: [],
    };
    const count = r.sample_count == null ? 1 : (num(r.sample_count) ?? 0);
    const explicitLost =
      num(r.loss_count) ??
      (r.loss_rate != null && r.loss_rate >= 0 && r.loss_rate <= 1
        ? r.loss_rate * count
        : null);
    const sent = count > 0 && (count === 1 || explicitLost != null) ? count : 0;
    const lost = sent
      ? Math.min(sent, explicitLost ?? (r.value < 0 ? sent : 0))
      : 0;
    task.points.push({
      t: timestamp(r.time),
      v: sent && sent === lost ? null : num(r.value),
      sent,
      lost,
      valid: sent - lost,
    });
    byId.set(r.task_id, task);
  }
  return [...byId.values()].map((p) => ({
    ...p,
    points: p.points.sort((a, b) => a.t - b.t),
  }));
}


export async function collectMetrics(meta: NodeInfo, range: ReportRange, signal: AbortSignal) {
  const { history } = await getHistory(meta.uuid, "metrics", 6, range, 1440, signal);
  const rows = history.metrics
    .filter((row) => row.ts * 1000 >= range.start && (row.ts + history.step) * 1000 <= range.end)
    .map((row) => monitorLoadRecord(meta.uuid, row, history.step, meta));
  const metrics: ReportMetric[] = METRIC_FIELDS.flatMap(([key, label, unit]) => {
    const points = rows.map((row) => ({ t: timestamp(row.time), v: num(row[key as keyof LoadRecord]), n: row.observedSeconds == null ? undefined : row.observedSeconds / 60 }));
    if (!points.some((point) => point.v != null)) return [];
    return [{
      key, label, unit, precision: "聚合桶均值", points,
      provenance: { metricKey: key, aggregation: "avg", downsampled: history.step > 60, intervalSeconds: history.step, retentionDays: null, deviceIndex: "", deviceName: "" },
    }];
  });
  return { metrics, source: {
    id: "metrics", name: "资源与流量历史", state: metrics.length ? "available" : "empty",
    detail: `极简探针分桶均值，每桶 ${history.step} 秒。周期累计流量来自节点快照。`,
  } satisfies ReportSource };
}

export async function collectPings(uuid: string, range: ReportRange, signal: AbortSignal) {
  const { history, start, end } = await getHistory(uuid, "ping", 6, range, 1440, signal);
  const { records, tasks } = monitorPingRecords(uuid, history, start, end);
  const pings = normalizeReportPings(records, tasks, range);
  return { pings, source: {
    id: "ping", name: "Ping 历史", state: records.length ? "partial" : "empty",
    detail: "延迟采用 hub 分桶中位数，丢包使用分桶比例。hub 未公开实际发送次数，报告中的样本单位为分桶。",
  } satisfies ReportSource };
}

type Obj = Record<string, unknown>;
const object = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
const array = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(object) : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
class ReportHttpError extends Error {
  constructor(public status: number) {
    super(`HTTP ${status}`);
  }
}
async function readJson(path: string, signal: AbortSignal): Promise<unknown> {
  check(signal);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(
    () =>
      controller.abort(new DOMException("读取报告数据超时", "TimeoutError")),
    30000,
  );
  try {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new ReportHttpError(response.status);
    const reader = response.body?.getReader();
    if (!reader) throw new Error("响应缺少正文");
    const parts: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16 * 1024 * 1024) {
        await reader.cancel();
        throw new Error("单次响应超过 16 MiB，请缩小范围");
      }
      parts.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}


async function networkV3(uuid: string, range: ReportRange, signal: AbortSignal) {
  const base = `/blackwhite-observatory/v3`, nodePath = `${base}/nodes/${encodeURIComponent(uuid)}`;
  const caps = object(await readJson(`${base}/capabilities`, signal));
  if (!Array.isArray(caps.modules) || caps.schema !== 3) throw new Error("网络报告能力响应无效");
  const evidence: NetworkEvidence[] = [], fullResults: ReportFullResult[] = [], warnings: string[] = [];
  const targetRefs = new Map<string, string>();
  const targetCounts = new Map<string, number>();
  const targetRef = (module: string, source: Obj, target: unknown, family: string, direction: unknown, protocol: unknown) => {
    const key = JSON.stringify([module, source.id || target || "", family, direction, protocol]);
    if (!targetRefs.has(key)) { const count = (targetCounts.get(module) || 0) + 1; targetCounts.set(module, count); targetRefs.set(key, `测点 ${count}`); }
    return targetRefs.get(key)!;
  };
  let partial = false, bytes = 0, unavailableRounds = 0, summaryApi: boolean | undefined;
  const append = (entry: NetworkEvidence) => {
    bytes += JSON.stringify(entry).length * 2;
    evidence.push(entry);
  };
  for (const module of caps.modules.filter((m): m is string => typeof m === "string")) {
    try {
      let cursor = "", pages = 0;
      const seen = new Set<string>();
      do {
        check(signal);
        if (seen.has(cursor) || pages++ >= 10000) { partial = true; warnings.push(`${module} 分页未正常结束。`); break; }
        seen.add(cursor);
        const suffix = `?module=${encodeURIComponent(module)}&limit=20&cursor=${encodeURIComponent(cursor)}`;
        let page: Obj;
        if (summaryApi !== false) {
          try { page = object(await readJson(`${nodePath}/history-summary${suffix}`, signal)); summaryApi = true; }
          catch (error) {
            if (!(error instanceof ReportHttpError) || ![404, 405].includes(error.status)) throw error;
            summaryApi = false;
            page = object(await readJson(`${nodePath}/rounds${suffix}`, signal));
          }
        } else page = object(await readJson(`${nodePath}/rounds${suffix}`, signal));
        if (!Array.isArray(page.rounds)) throw new Error("网络轮次分页响应无效");
        for (const round of array(page.rounds)) {
          const start = timestamp(round.startedAt || round.plannedAt || round.completedAt), end = timestamp(round.completedAt);
          if (!(start < range.end) || (Number.isFinite(end) && end < range.start)) continue;
          if (evidence.length >= 100000 || bytes > INPUT_LIMIT / 2) { partial = true; break; }
          let expired = round.detailAvailable === false;
          let full: Obj;
          try {
            if (expired && Array.isArray(round.slots)) full = round;
            else full = object(await readJson(`${nodePath}/rounds/${encodeURIComponent(str(round.id))}`, signal));
            expired = expired || full.detailAvailable === false;
            if (!Array.isArray(full.slots) || (!expired && !Array.isArray(full.measurements))) throw new Error("网络轮次明细响应无效");
          } catch (error) {
            check(signal); partial = true; unavailableRounds++;
            if (Number.isFinite(end) && end >= range.start && end < range.end)
              append({ id: `v3:${str(round.id)}`, module, time: end, state: str(round.state), target: "", direction: "", source: "轮次明细不可用", summaryOnly: true,
                family: str(round.family), detail: projectEvidence({ counts: round.counts, detailAvailable: false }) });
            continue;
          }
          const measurements = array(full.measurements), matched = new Set(measurements.map(m => str(m.slotId)));
          const family = str(object(full.parameters).family) || str(round.family);
          for (const measurement of measurements) {
            if (measurement.nodeUuid && measurement.nodeUuid !== uuid) { partial = true; continue; }
            const t = timestamp(measurement.completedAt), started = timestamp(measurement.startedAt);
            if (!Number.isFinite(t) || t < range.start || t >= range.end) continue;
            const source = object(measurement.source), options = object(measurement.options);
            const snapshot = projectFullResult(module, str(round.id), measurement);
            if (snapshot) {
              const size = JSON.stringify(snapshot).length * 2;
              if (bytes + size <= INPUT_LIMIT / 2) { fullResults.push(snapshot); bytes += size; }
              else { partial = true; warnings.push("完整检测原始结果超过报告容量，部分结果未纳入。"); }
            }
            append({ id: `v3:${str(round.id)}:${str(measurement.id)}`, module, time: t,
              startedAt: Number.isFinite(started) ? started : undefined, state: str(object(measurement.data).state),
              target: str(measurement.target), direction: str(measurement.direction),
              source: [source.provider, source.name, source.city, source.carrier].filter(v => typeof v === "string").join(" · "),
              family: str(options.family) || family, city: str(source.city), carrier: str(source.carrier),
              provider: str(source.provider), protocol: str(options.protocol), targetRef: targetRef(module, source, measurement.target, str(options.family) || family, measurement.direction, options.protocol),
              detail: projectEvidence({ ...object(measurement.data), protocol: options.protocol, family: str(options.family) || family }) });
          }
          if (expired) partial = true;
          for (const slot of array(full.slots)) {
            if (matched.has(str(slot.id))) continue;
            const slotTime = timestamp(slot.completedAt), t = Number.isFinite(slotTime) ? slotTime : end;
            if (!Number.isFinite(t) || t < range.start || t >= range.end) continue;
            const source = object(slot.source), options = object(slot.options), saved = object(slot.metrics);
            append({ id: `v3:${str(round.id)}:slot:${str(slot.id)}`, module, time: t,
              state: str(slot.state), target: str(slot.target), direction: str(slot.direction),
              source: [source.provider, source.name, source.city, source.carrier].filter(v => typeof v === "string").join(" · ") || "未完成的检测项",
              family, city: str(source.city), carrier: str(source.carrier), provider: str(source.provider), protocol: str(options.protocol), targetRef: targetRef(module, source, slot.target, family, slot.direction, options.protocol),
              summaryOnly: expired, detail: projectEvidence({ ...saved, state: slot.state, family, protocol: options.protocol, detailAvailable: !expired }) });
          }
          if (expired && !array(full.slots).length && Number.isFinite(end) && end >= range.start && end < range.end)
            append({ id: `v3:${str(round.id)}`, module, time: end, state: str(round.state), target: "", direction: "", source: "网络报告 v3", summaryOnly: true,
              family, detail: projectEvidence({ counts: round.counts, detailAvailable: false }) });
        }
        cursor = str(page.nextCursor);
        if (evidence.length >= 100000 || bytes > INPUT_LIMIT / 2) { partial = true; warnings.push("网络观测超过单份报告预算，已保留先读取的记录。"); break; }
      } while (cursor);
    } catch (error) {
      check(signal); partial = true;
      warnings.push(`${module} 查询失败${error instanceof ReportHttpError ? `（HTTP ${error.status}）` : ""}，其余模块已保留。`);
    }
  }
  if (unavailableRounds) warnings.push(`${unavailableRounds} 个轮次明细不可用，保留可读取的轮次摘要。`);
  const retention = object(caps.retention);
  return { evidence, fullResults, source: { id: "network-v3", name: "网络报告 v3", state: partial ? "partial" : evidence.length ? "available" : "empty",
    detail: `只汇总既有测量；明细保留 ${num(retention.detailDays) ?? "未知"} 天，摘要 ${num(retention.summaryDays) ?? "未知"} 天。${partial ? "存在明细过期、查询失败或预算限制，不能保证全部证据完整。" : "已完成所有模块分页。"}${warnings.join(" ")}` } satisfies ReportSource };
}


export interface ReportRequest {
  resultStyle?: "unified" | "original";
  network?: boolean;
  meta: NodeInfo;
  current?: NodeMetrics;
  range: ReportRange;
  theme: "light" | "dark";
  showAddresses: boolean;
  compare: boolean;
}

export async function collectReportInput(request: ReportRequest, signal: AbortSignal, progress: (text: string) => void): Promise<ReportInput> {
  const now = Date.now();
  const range = { ...request.range };
  validateReportRange(range, now);
  check(signal);

  async function collect(period: ReportRange) {
    const [metrics, pings] = await Promise.allSettled([
      collectMetrics(request.meta, period, signal),
      collectPings(request.meta.uuid, period, signal),
    ]);
    check(signal);
    return {
      metrics: metrics.status === "fulfilled" ? metrics.value.metrics : [],
      pings: pings.status === "fulfilled" ? pings.value.pings : [],
      sources: [
        metrics.status === "fulfilled" ? metrics.value.source : sourceError("metrics", "资源与流量历史", metrics.reason),
        pings.status === "fulfilled" ? pings.value.source : sourceError("ping", "Ping 历史", pings.reason),
      ],
    };
  }

  progress("正在读取资源与延迟历史…");
  const observation = request.network ? networkV3(request.meta.uuid, range, signal).catch((error) => {
    check(signal);
    return { evidence: [], fullResults: [], source: sourceError("network-v3", "网络观测", error) };
  }) : Promise.resolve(null);
  let data = await collect(range);
  const extra = await observation;
  if (range.allHistory) {
    let earliest = range.end;
    for (const { points } of [...data.metrics, ...data.pings]) {
      for (const point of points) earliest = Math.min(earliest, point.t);
    }
    for (const item of extra?.evidence ?? []) earliest = Math.min(earliest, item.time);
    if (earliest < range.end) {
      range.start = earliest;
      // A long retained window may put a short reporting history in hourly buckets.
      // Reuse the first observed boundary to request finer points when possible.
      if (range.end - range.start < 7 * 86_400_000) {
        const refined = await collect(range);
        if (refined.metrics.length && refined.pings.some((ping) => ping.points.length)) data = refined;
        else {
          if (refined.metrics.length) data.metrics = refined.metrics;
          if (refined.pings.some((ping) => ping.points.length)) data.pings = refined.pings;
        }
      }
    }
    data.sources.push({ id: "all-history", name: "全部历史范围", state: earliest < range.end ? "available" : "empty",
      detail: "查询范围受 hub 保留期限制；图表由首个可读时间桶开始。" });
  }
  if (extra) data.sources.push(extra.source);
  const reportId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() :
    `rpt-${now.toString(36)}-${[...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const input: ReportInput = {
    schemaVersion: 1, reportId, generatedAt: now, range, theme: request.theme,
    showAddresses: request.showAddresses, backend: "Monitor Probe",
    node: reportNode(request.meta, request.current), network: extra?.evidence ?? [], fullResults: extra?.fullResults ?? [], resultStyle: request.resultStyle, ...data,
  };
  if (request.compare && !range.allHistory) {
    progress("正在读取前一等长区间…");
    const previous = { ...range, end: range.start, start: Math.max(0, 2 * range.start - range.end) };
    input.previous = { range: previous, ...await collect(previous) };
  }
  progress("正在整理报告…");
  return redactReport(input);
}
