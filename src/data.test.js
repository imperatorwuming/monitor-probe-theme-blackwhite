import { test } from "node:test";
import assert from "node:assert/strict";
import { availableHours, billingMonths, exchangeRates, hour, normalizeHistory, normalizeSnapshot, timeWindow, trafficHistory } from "./data.js";
import { offlineReport, reportData } from "./report.js";

const now = 1_795_000_000_000;
const common = { id: 4, name: "London", public: true, online: true, last_seen: now / 1000, month_tx: 10, month_rx: 0 };
test("public snapshots scrub administrator fields and distinguish missing live data", () => {
  const body = { nodes: [
    { ...common, metrics: { cpu: "17" }, ipv4: "198.51.100.44", remark: "private note" },
    { ...common, id: 9, public: false },
    { id: -2 },
  ] };
  const [view] = normalizeSnapshot(body).nodes;
  assert.equal(normalizeSnapshot(body).nodes.length, 1);
  assert.equal(view.live, null);
  assert.equal(view.online, true);
  assert.equal(view.quotaUsed, 10);
  assert.equal(view.addresses, undefined);
  assert.equal(view.remark, undefined);
  assert.equal(normalizeSnapshot({ ...body, admin: true }).nodes[0].addresses[0], "198.51.100.44");
});

test("retention bounds request width and older custom ranges use the current-time window", () => {
  assert.deepEqual(availableHours(1), [1, 6, 24]);
  assert.equal(availableHours(30).at(-1), 720);
  const result = timeWindow(6, 72, now - 20 * hour, now - 18 * hour, now);
  assert.deepEqual(result, { first: now - 20 * hour, last: now - 18 * hour, hours: 20 });
  assert.equal(timeWindow(100, 72, undefined, undefined, now).hours, 72);
});

test("preserves loss and nullable readings and integrates only observed traffic", () => {
  const one = now - 120_000;
  const edge = now - 60_000;
  const history = normalizeHistory({
    step: 60, probes: { 4: "Transit" }, loss: { 4: 10 },
    metrics: [{ ts: one / 1000, cpu: 17, net_rx: 40, net_tx: 70, minutes: 0.5 }, { ts: edge / 1000, cpu: 0, net_rx: 80, net_tx: 90, minutes: 0 }],
    ping: [{ ts: one / 1000, task_id: 4, latency: null }, { ts: edge / 1000, task_id: 4, latency: 12, loss: 17 }],
  }, { first: now - 180_000, last: now, whole: true });
  assert.deepEqual(trafficHistory(history), { rx: 1200, tx: 2100, seconds: 30 });
  assert.equal(history.probes[0].loss, 10);
  assert.deepEqual(history.probes[0].samples.map(({ rtt, loss }) => [rtt, loss]), [[null, 100], [12, 17]]);
  assert.equal(history.metrics[1].cpu, 0);
  assert.equal(history.metrics[1].swap, null);
});

test("reports escape node data and omit authorized private metadata from offline exports", () => {
  const [node] = normalizeSnapshot({ admin: true, nodes: [{ ...common, name: "<script>alert(1)</script>", remark: "private note" }] }).nodes;
  const window = { first: now - hour, last: now };
  const data = reportData(node, normalizeHistory({ metrics: [], ping: [] }, window), window);
  assert.equal(data.node.remark, undefined);
  const output = offlineReport(data, []);
  assert.match(output, /&lt;script&gt;/);
  assert.doesNotMatch(output, /<script>|private note/);
});

test("validates exchange rates and supports named and explicit billing cycles", () => {
  assert.deepEqual(exchangeRates('{"USD":7.2,"JPY":0.05}'), { CNY: 1, USD: 7.2, JPY: 0.05 });
  assert.throws(() => exchangeRates('{"USD":-1}'));
  assert.equal(billingMonths("18m"), 18);
  assert.equal(billingMonths("once"), 0);
});
