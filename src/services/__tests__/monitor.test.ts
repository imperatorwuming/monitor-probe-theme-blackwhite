import { describe, expect, it } from "vitest";
import { historyWindow, resolveThemeConfig } from "@/services/api";
import { historySchema, monitorLoadRecord, monitorPingRecords, snapshotSchema } from "@/services/monitor";
import { getTrafficRangeUsage } from "@/utils/trafficRange";
import { getPingLossPercent } from "@/utils/pingSamples";

const start = 1_795_000_000_000;
describe("Monitor theme data contract", () => {
  it("discards invalid nodes and redacts panel-only fields on a public snapshot", () => {
    const node = { id: 7, name: "Tokyo", public: true, online: true,
      ipv4: "198.51.100.10", remark: "internal", metrics: { cpu: 10 }, month_rx: 0, total_rx: 31 };
    const [item] = snapshotSchema.parse({ admin: false, nodes: [node, { ...node, id: 8, public: false }, null] });
    expect(item?.meta).toMatchObject({ uuid: "00000000-0000-4000-8000-000000000007", ipv4: "", name: "Tokyo" });
    expect(item?.meta.remark).toBeUndefined();
    expect(item?.traffic).toMatchObject({ monthDown: 0, totalDown: 31 });
    expect(item).toMatchObject({ live: null, online: true });
    const panel = snapshotSchema.parse({ admin: true, nodes: [{ ...node, public: false }] });
    expect(panel[0]?.meta).toMatchObject({ hidden: true, ipv4: "198.51.100.10", remark: "internal" });
  });

  it("integrates observed minutes and retains fractional losses", () => {
    const history = historySchema.parse({
      metrics: [{ ts: start / 1000, net_rx: 100, net_tx: 250, minutes: 1 }],
      ping: [{ ts: start / 1000, task_id: 4, latency: 32, loss: 20 }],
      probes: { 4: "Tokyo IPv4" }, step: 120,
    });
    const rows = history.metrics.map((row) => monitorLoadRecord("7", row, history.step));
    expect(getTrafficRangeUsage(rows, start, start + 120_000)).toMatchObject({
      up: 15_000, down: 6_000, quality: "partial",
    });
    const { records, tasks } = monitorPingRecords("7", history, start, start + 120_000);
    expect(tasks.map((task) => task.name)).toEqual(["Tokyo IPv4"]);
    expect(getPingLossPercent(records)).toBe(20);
  });

  it("honors the retention limit and accepts the comparison page's seconds", () => {
    const now = start + 24 * 3_600_000;
    expect(historyWindow(1, { start: start / 1000, end: start / 1000 + 3600 }, now, 48)).toEqual({
      start, end: start + 3_600_000, queryHours: 24,
    });
    expect(historyWindow(100, undefined, now, 12).queryHours).toBe(12);
  });

  it("merges supported panel overrides with the studio and drops malformed settings", () => {
    expect(resolveThemeConfig({
      studio: '{"defaultAppearance":"dark","desktopNodeViewMode":"compact"}',
      defaultAppearance: "crystal-dark",
      showPingChart: 1,
    })).toMatchObject({ defaultAppearance: "crystal-dark", showPingChart: true, desktopNodeViewMode: "compact" });
    expect(resolveThemeConfig({ studio: "{" })).toMatchObject({ defaultAppearance: "system" });
  });
});
