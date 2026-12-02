import { monitorNodeId } from "../../network-observatory/shared-identity.mjs";
import type { z } from "zod";
import manifest from "../../theme.json";
import type {
  AdminClient, LoadRecordsResponse, Me, NodeInfo, PingRecord, PingRecordsResponse, PingTask, PublicConfig,
} from "@/types/monitorModel";
import type { PingOverviewResult } from "@/types/monitorPresentation";
import { fetchWithTimeout } from "@/utils/abort";
import {
  historySchema, monitorLoadRecord, monitorPingRecords, siteSchema, snapshotSchema,
  type MonitorHistory, type MonitorSnapshot,
} from "./monitor";

export type ComparisonLoadType = "all" | "traffic" | "cpu" | "ram" | "swap" | "load" | "disk" | "network" | "process" | "connections";
export type ComparisonLoadRecords = Record<string, LoadRecordsResponse["records"]>;
export interface ComparisonTimeRange {
  start?: Date | number | string | null;
  end?: Date | number | string | null;
}

const configPath = `/api/themes/${manifest.short}/config`;
const HOUR = 3_600_000;

export class ApiRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly path: string) {
    super(message);
    this.name = "ApiRequestError";
  }
}

async function request(path: string, init: RequestInit = {}, signal?: AbortSignal) {
  const response = await fetchWithTimeout(path, { credentials: "same-origin", ...init }, 18_000, signal);
  if (!response.ok) {
    const message = response.headers.get("content-type")?.startsWith("text/plain")
      ? (await response.text()).trim().slice(0, 250)
      : "";
    throw new ApiRequestError(message || `极简探针请求失败（HTTP ${response.status}）`, response.status, path);
  }
  return response;
}

async function read<S extends z.ZodTypeAny>(path: string, schema: S, signal?: AbortSignal): Promise<z.output<S>> {
  const response = await request(path, {}, signal);
  try {
    return schema.parse(await response.json());
  } catch {
    throw new ApiRequestError("收到无法识别的极简探针数据", response.status, path);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readConfig() {
  const value: unknown = await (await request(configPath)).json();
  if (!isObject(value)) throw new Error("主题设置格式有误");
  return value;
}

const fields = manifest.config.filter((field) => field.type !== "title" && field.key !== "studio");
const priorConfigKeys: Record<string, string> = {
  defaultAppearance: "appearance", showPingChart: "ping", showGroupTabs: "groups", showHomeOverview: "overview",
};
function validField(field: typeof fields[number], value: unknown) {
  if (field.type === "select") return field.options?.some((option) => option.value === value);
  return typeof value === typeof field.default;
}

export function resolveThemeConfig(saved: Record<string, unknown>) {
  let studio: Record<string, unknown> = {};
  try {
    const value: unknown = typeof saved.studio === "string" ? JSON.parse(saved.studio) : {};
    if (isObject(value)) studio = value;
  } catch {
    // Old and invalid settings fall back to the manifest.
  }
  return {
    ...(saved.layout === "table" ? { desktopNodeViewMode: "list" as const } : saved.layout === "compact" ? { desktopNodeViewMode: "compact" as const } : {}),
    ...studio,
    ...Object.fromEntries(fields.map((field) => {
      const key = field.key!;
      const earlierKey = priorConfigKeys[key];
      const value = saved[key] ?? (earlierKey ? saved[earlierKey] : undefined);
      return [key, validField(field, value) ? value : field.default];
    })),
  };
}

let siteRequest: Promise<z.output<typeof siteSchema>> | undefined;
let historyDays = 7;
function getSite() {
  siteRequest ??= read("/api/me", siteSchema).then((site) => {
    historyDays = site.history_days;
    return site;
  }).finally(() => { siteRequest = undefined; });
  return siteRequest;
}

export async function getMe(): Promise<Me> {
  const site = await getSite();
  return { logged_in: site.authed, username: "", uuid: "" };
}

export async function getPublic(): Promise<PublicConfig> {
  const [site, saved] = await Promise.all([getSite(), readConfig().catch(() => ({}))]);
  return {
    sitename: site.site_name, description: "", theme: manifest.short,
    allow_cors: false, disable_password_login: false, oauth_enable: false,
    private_site: !site.public_page, record_enabled: true,
    record_preserve_time: site.history_days * 24, ping_record_preserve_time: site.history_days * 24,
    custom_head: "", custom_body: "", theme_settings: resolveThemeConfig(saved),
  };
}

export async function saveThemeSettings(theme: string, settings: Record<string, unknown>): Promise<void> {
  if (theme !== manifest.short) throw new Error("主题标识不匹配");
  const saved = await readConfig();
  const studio = { ...settings };
  for (const field of fields) {
    const key = field.key!;
    if (Object.hasOwn(studio, key)) {
      if (priorConfigKeys[key]) delete saved[priorConfigKeys[key]!];
      if (studio[key] === field.default) delete saved[key];
      else if (validField(field, studio[key])) saved[key] = studio[key];
      delete studio[key];
    }
  }
  if ("studio" in saved || Object.keys(studio).length) saved.studio = JSON.stringify(studio);
  const body = JSON.stringify(saved);
  if (new TextEncoder().encode(body).byteLength > 64 * 1024) throw new Error("主题设置超过 64 KiB，请减少节点覆盖配置。");
  await request(configPath, { method: "PUT", headers: { "Content-Type": "application/json" }, body });
}

export function getSnapshot(signal?: AbortSignal): Promise<MonitorSnapshot> {
  return read("/api/nodes", snapshotSchema, signal);
}

export async function getAdminClients(): Promise<AdminClient[]> {
  return (await getSnapshot()).map(({ meta }) => meta);
}

const historyQueue: (() => void)[] = [];
let activeHistory = 0;
async function withHistorySlot<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    function abort() {
      const index = historyQueue.indexOf(start);
      if (index >= 0) historyQueue.splice(index, 1);
      reject(signal?.reason);
    }
    function start() {
      signal?.removeEventListener("abort", abort);
      activeHistory += 1;
      resolve();
    }
    if (activeHistory < 3) start();
    else {
      historyQueue.push(start);
      signal?.addEventListener("abort", abort, { once: true });
    }
  });
  try {
    if (signal?.aborted) throw signal.reason;
    return await task();
  } finally {
    activeHistory -= 1;
    historyQueue.shift()?.();
  }
}

function time(value: Date | number | string | null | undefined, fallback: number): number {
  const result = typeof value === "number" ? (value > 0 && value < 1e11 ? value * 1000 : value) : value == null ? NaN : new Date(value).getTime();
  return Number.isFinite(result) ? result : fallback;
}

export function historyWindow(hours: number, range?: ComparisonTimeRange, now = Date.now(), retentionHours = historyDays * 24) {
  const duration = Number.isFinite(hours) && hours > 0 ? hours : 6;
  const end = Math.min(now, time(range?.end, now));
  const earliest = now - retentionHours * HOUR;
  const start = Math.max(earliest, time(range?.start, end - duration * HOUR));
  const queryHours = Math.max(1, Math.min(retentionHours, Math.ceil((now - start) / HOUR)));
  return { start, end, queryHours };
}

export function getComparisonRecordsMaxCount(hours: number, recordsPerHour = 60) {
  return Math.max(60, Math.min(1440, Math.ceil((Number.isFinite(hours) ? hours : 6) * recordsPerHour)));
}

export async function getHistory(uuid: string, series: "metrics" | "ping", hours: number, range?: ComparisonTimeRange, maxPoints = 1440, signal?: AbortSignal) {
  const id = monitorNodeId(uuid);
  if (id === null) throw new Error("无效的节点 ID");
  const window = historyWindow(hours, range);
  const empty: MonitorHistory = { metrics: [], ping: [], probes: {}, loss: {}, step: 60 };
  if (window.end <= window.start) return { ...window, history: empty };
  const params = new URLSearchParams({
    hours: String(window.queryHours), series, points: String(getComparisonRecordsMaxCount(maxPoints, 1)),
  });
  const path = `/api/nodes/${id}/metrics?${params}`;
  const history = await withHistorySlot(() => read(path, historySchema, signal), signal);
  return { ...window, history };
}

export async function getLoadRecords(uuid: string, hours = 6, node?: NodeInfo, range?: ComparisonTimeRange, signal?: AbortSignal): Promise<LoadRecordsResponse> {
  const { start, end, history } = await getHistory(uuid, "metrics", hours, range, 1440, signal);
  const records = history.metrics
    .filter((row) => row.ts * 1000 + history.step * 1000 > start && row.ts * 1000 <= end)
    .map((row) => monitorLoadRecord(uuid, row, history.step, node))
    .sort((a, b) => Number(a.time) - Number(b.time));
  return { count: records.length, records };
}

export async function getComparisonLoadRecords({
  uuids, hours = 6, nodes, range, maxPoints, signal,
}: {
  uuids: string[]; hours?: number; loadType: ComparisonLoadType;
  nodes?: NodeInfo[]; range?: ComparisonTimeRange; maxPoints?: number; signal?: AbortSignal;
}): Promise<ComparisonLoadRecords> {
  const meta = new Map(nodes?.map((node) => [node.uuid, node]));
  return Object.fromEntries(await Promise.all([...new Set(uuids)].map(async (uuid) => {
    const { start, end, history } = await getHistory(uuid, "metrics", hours, range, maxPoints, signal);
    return [uuid, history.metrics
      .filter((row) => row.ts * 1000 + history.step * 1000 > start && row.ts * 1000 <= end)
      .map((row) => monitorLoadRecord(uuid, row, history.step, meta.get(uuid)))
      .sort((a, b) => Number(a.time) - Number(b.time))];
  })));
}

export async function getPingRecords(uuid: string, hours = 6, range?: ComparisonTimeRange, signal?: AbortSignal): Promise<PingRecordsResponse> {
  const { start, end, history } = await getHistory(uuid, "ping", hours, range, 1440, signal);
  const { records, tasks } = monitorPingRecords(uuid, history, start, end);
  return { count: records.length, records, tasks, from: start, to: end };
}

function mergeTasks(lists: PingTask[][]) {
  const merged = new Map<number, PingTask>();
  for (const task of lists.flat()) {
    const old = merged.get(task.id);
    merged.set(task.id, old ? { ...old, clients: [...new Set([...old.clients, ...task.clients])] } : task);
  }
  return [...merged.values()].map((task, index) => ({ ...task, weight: index }));
}

export async function getComparisonPingRecords({
  uuids, hours = 6, range, signal,
}: {
  uuids: string[]; hours?: number; range?: ComparisonTimeRange; signal?: AbortSignal;
}): Promise<PingRecordsResponse> {
  const histories = await Promise.all([...new Set(uuids)].map((uuid) => getPingRecords(uuid, hours, range, signal)));
  const records = histories.flatMap((result) => result.records).sort((a, b) => Number(a.time) - Number(b.time));
  const window = historyWindow(hours, range);
  return { count: records.length, records, tasks: mergeTasks(histories.map((result) => result.tasks)), from: window.start, to: window.end };
}

export async function getAdminPingTasks(): Promise<PingTask[]> {
  const snapshot = await getSnapshot();
  const histories = await Promise.all(snapshot.map(async ({ meta }) => {
    const { start, end, history } = await getHistory(meta.uuid, "ping", 1, undefined, 60);
    return monitorPingRecords(meta.uuid, history, start, end).tasks;
  }));
  return mergeTasks(histories);
}

export async function getPingOverviewForNodes(uuids: string[], options?: { signal?: AbortSignal }): Promise<PingOverviewResult> {
  const end = Date.now();
  const start = end - HOUR;
  const results = await Promise.all([...new Set(uuids)].map(async (uuid) => {
    const { history } = await getHistory(uuid, "ping", 1, { start, end }, 60, options?.signal);
    const { records, tasks } = monitorPingRecords(uuid, history, start, end);
    const byTask = new Map<number, PingRecord[]>();
    for (const record of records) {
      const points = byTask.get(record.task_id);
      if (points) points.push(record);
      else byTask.set(record.task_id, [record]);
    }
    const stats = Object.fromEntries(tasks.flatMap((task) => {
      const points = byTask.get(task.id) ?? [];
      if (!points.length) return [];
      const valid = points.map((point) => point.value).filter((value) => value > 0);
      const loss = history.loss[task.id] ?? 0;
      return [[task.id, {
        name: task.name, total: points.length, lost: Math.round(points.length * loss / 100), loss,
        min: valid.length ? Math.min(...valid) : 0, max: valid.length ? Math.max(...valid) : 0,
        avg: valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0,
        latest: valid.at(-1) ?? -1, tail: 0,
      }]];
    }));
    const series = Object.fromEntries([...byTask].map(([id, points]) => [id, points.map((point) => ({
      time: point.time, value: point.value, sample_count: 1, loss_count: point.loss_rate ?? 0, loss: (point.loss_rate ?? 0) * 100,
    }))]));
    return { uuid, tasks, stats, series };
  }));
  return {
    from: start, to: end, tasks: mergeTasks(results.map((result) => result.tasks)),
    stats: Object.fromEntries(results.map((result) => [result.uuid, result.stats])),
    series: Object.fromEntries(results.map((result) => [result.uuid, result.series])),
  };
}
