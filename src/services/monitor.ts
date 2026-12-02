import { observationIdentity } from "../../network-observatory/shared-identity.mjs";
import { z } from "zod";
import { NodeInfoSchema, type LoadRecord, type PingRecord, type PingTask } from "@/types/monitorModel";

const numeric = z.number().finite().nonnegative();
const numberOrZero = numeric.catch(0);
const live = z.object({
  cpu: numeric.max(100),
  load: z.tuple([numeric, numeric, numeric]),
  mem_total: numeric,
  mem_used: numeric,
  swap_total: numeric,
  swap_used: numeric,
  disk_total: numeric,
  disk_used: numeric,
  net_rx: numeric,
  net_tx: numeric,
  tcp: numeric,
  udp: numeric,
  procs: numeric,
  uptime: numeric,
});
const node = z.object({
  id: z.number().int().safe().positive(),
  name: z.string().catch(""),
  public: z.boolean().catch(false),
  online: z.boolean().catch(false),
  metrics: live.nullable().catch(null),
  last_seen: numberOrZero,
  sort: z.number().finite().catch(0),
  country: z.string().catch(""),
  group: z.string().catch(""),
  cpu_name: z.string().catch(""),
  cpu_cores: numberOrZero,
  arch: z.string().catch(""),
  virt: z.string().catch(""),
  os: z.string().catch(""),
  kernel: z.string().catch(""),
  agent_version: z.string().catch(""),
  ipv4: z.string().catch(""),
  ipv6: z.string().catch(""),
  addresses: z.array(z.object({ address: z.string() })).optional().catch(undefined),
  remark: z.string().catch(""),
  public_remark: z.string().catch(""),
  mem_total: numberOrZero,
  swap_total: numberOrZero,
  disk_total: numberOrZero,
  price: numberOrZero,
  billing_cycle: z.string().catch(""),
  currency: z.string().catch(""),
  expires_at: z.string().nullable().catch(null),
  total_rx: numberOrZero,
  total_tx: numberOrZero,
  month_rx: numeric.optional().catch(undefined),
  month_tx: numeric.optional().catch(undefined),
  month_start: z.string().catch(""),
  day_rx: numeric.optional().catch(undefined),
  day_tx: numeric.optional().catch(undefined),
  traffic_limit: numberOrZero,
  traffic_base: z.literal(1000).or(z.literal(1024)).catch(1024),
  traffic_mode: z.string().catch("sum"),
  traffic_reset_day: numeric.optional().catch(undefined),
  traffic_reset_time: numeric.optional().catch(undefined),
  billing_timezone: z.string().optional().catch(undefined),
});
export const snapshotSchema = z.object({ admin: z.boolean().catch(false), nodes: z.array(z.unknown()) })
  .transform(({ admin, nodes }) => {
    const seen = new Set<number>();
    return nodes.flatMap((value) => {
      const parsed = node.safeParse(value);
      if (!parsed.success || seen.has(parsed.data.id) || (!admin && !parsed.data.public)) return [];
      seen.add(parsed.data.id);
      const n = parsed.data;
      const addresses = n.addresses?.map(({ address }) => address);
      return [{
        meta: NodeInfoSchema.parse({
          uuid: observationIdentity(n.id), name: n.name, hidden: !n.public, group: n.group,
          region: n.country.toLowerCase(), cpu_name: n.cpu_name, cpu_cores: n.cpu_cores,
          arch: n.arch, virtualization: n.virt, os: n.os, kernel_version: n.kernel,
          version: n.agent_version, mem_total: n.mem_total, swap_total: n.swap_total,
          disk_total: n.disk_total, weight: n.sort, price: n.price, currency: n.currency,
          billing_cycle: n.billing_cycle, expired_at: n.expires_at, public_remark: n.public_remark,
          ...(admin ? {
            remark: n.remark,
            ipv4: addresses?.find((address) => !address.includes(":")) ?? n.ipv4,
            ipv6: addresses?.find((address) => address.includes(":")) ?? n.ipv6,
            billing_timezone: n.billing_timezone,
            traffic_reset_time: n.traffic_reset_time,
          } : {}),
          traffic_limit: n.traffic_limit, traffic_limit_type: n.traffic_mode,
          traffic_base: n.traffic_base, traffic_reset_day: n.traffic_reset_day,
        }),
        traffic: {
          totalDown: n.total_rx, totalUp: n.total_tx,
          monthDown: n.month_rx, monthUp: n.month_tx, monthStart: n.month_start,
          dayDown: n.day_rx, dayUp: n.day_tx,
        },
        online: n.online,
        lastSeen: n.last_seen * 1000,
        live: n.online ? n.metrics : null,
      }];
    });
  });

export type MonitorSnapshot = z.infer<typeof snapshotSchema>;
export type MonitorTraffic = MonitorSnapshot[number]["traffic"];

export const siteSchema = z.object({
  site_name: z.string().catch("Monitor"),
  authed: z.boolean(),
  public_page: z.boolean(),
  history_days: z.number().int().min(1).max(365).catch(7),
});

const historyMetric = z.object({
  ts: numeric.positive(),
  cpu: numeric.optional().catch(undefined),
  cpu_max: numeric.optional().catch(undefined),
  mem_used: numeric.optional().catch(undefined),
  swap_used: numeric.optional().catch(undefined),
  disk_used: numeric.optional().catch(undefined),
  net_rx: numeric.optional().catch(undefined),
  net_tx: numeric.optional().catch(undefined),
  net_rx_max: numeric.optional().catch(undefined),
  net_tx_max: numeric.optional().catch(undefined),
  tcp: numeric.optional().catch(undefined),
  udp: numeric.optional().catch(undefined),
  procs: numeric.optional().catch(undefined),
  minutes: numeric.optional().catch(undefined),
});
const historyPing = z.object({
  ts: numeric.positive(),
  task_id: z.number().positive().int().safe(),
  latency: numeric.nullable(),
  loss: numeric.max(100).optional().catch(undefined),
  band: z.tuple([numeric, numeric]).optional().catch(undefined),
});

const records = <S extends z.ZodTypeAny>(schema: S) => z.array(z.unknown()).transform((values) =>
  values.flatMap((value) => {
    const result = schema.safeParse(value);
    return result.success ? [result.data as z.output<S>] : [];
  }),
);

export const historySchema = z.object({
  metrics: records(historyMetric),
  ping: records(historyPing),
  probes: z.record(z.string(), z.string()).catch({}),
  loss: z.record(z.string(), numeric.max(100)).catch({}),
  step: numeric.positive().catch(60),
});
export type MonitorHistory = z.infer<typeof historySchema>;

export function monitorLoadRecord(client: string, row: MonitorHistory["metrics"][number], step: number, node?: { mem_total: number; swap_total: number; disk_total: number }): LoadRecord {
  return {
    client, time: row.ts * 1000,
    cpu: row.cpu ?? NaN, gpu: NaN, temp: NaN, load: NaN,
    ram: row.mem_used ?? NaN, ram_total: node?.mem_total ?? 0,
    swap: row.swap_used ?? NaN, swap_total: node?.swap_total ?? 0,
    disk: row.disk_used ?? NaN, disk_total: node?.disk_total ?? 0,
    net_in: row.net_rx ?? NaN, net_out: row.net_tx ?? NaN,
    net_total_up: NaN, net_total_down: NaN,
    process: row.procs ?? NaN, connections: row.tcp ?? NaN, connections_udp: row.udp ?? NaN,
    bucketSeconds: step,
    observedSeconds: row.minutes == null ? 0 : Math.min(step, row.minutes * 60),
  };
}

export function monitorPingRecords(client: string, history: MonitorHistory, start: number, end: number) {
  const records: PingRecord[] = history.ping.flatMap((row) => {
    const time = row.ts * 1000;
    if (time < start || time > end) return [];
    const lossRate = row.latency == null ? 1 : (row.loss ?? 0) / 100;
    return [{
      client, task_id: row.task_id, time,
      value: row.latency == null ? -1 : Math.max(row.latency, 0.001),
      loss_rate: lossRate,
      // The hub exposes bucket percentages, with no attempt counts. Keep one
      // visual bucket as a unit of weight and carry the reported loss fraction.
      sample_count: 1,
      loss_count: lossRate,
    }];
  });
  const tasks = new Map<number, PingTask>();
  for (const id of new Set([...records.map((row) => row.task_id), ...Object.keys(history.probes).map(Number)])) {
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    tasks.set(id, {
      id, name: history.probes[id] || `任务 #${id}`, interval: 60, clients: [client],
      loss: history.loss[id] ?? 0, type: "", target: "", weight: tasks.size,
    });
  }
  return { records, tasks: [...tasks.values()] };
}
