import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createObservatory } from "../server.mjs";
import { monitorInventory, readSession, redactPublished } from "../monitor-hub.mjs";
import { monitorNodeId, observationIdentity } from "../shared-identity.mjs";

const open = observationIdentity(56);
const hidden = observationIdentity(57);
const fixture = { id: 56, name: "Public fixture", public: true, group: "A", ipv4: "198.51.100.2" };
const cookie = "monitor_session=" + "a".repeat(64);

test("Monitor node identities round trip across both services", () => {
  for (const id of [1, 57, 2 ** 48, Number.MAX_SAFE_INTEGER]) {
    assert.equal(monitorNodeId(observationIdentity(id)), id);
    assert.equal(monitorNodeId(String(id)), id);
  }
  assert.equal(observationIdentity(0), null);
  assert.equal(monitorNodeId("9999999999999999999"), null);
  assert.equal(monitorNodeId("../1"), null);
});

test("public inventory and projections only contain authorized nodes", () => {
  const rows = monitorInventory({ nodes: [fixture, { ...fixture, id: 57, public: false }] });
  assert.deepEqual(rows, [{ uuid: open, name: "Public fixture", group: "A", hidden: false, ip: "", ipv6: "" }]);
  const result = redactPublished({ nodes: { [open]: 1, [hidden]: 2 }, diagnostics: { [hidden]: 3 },
    published: [hidden, open], configuredFamilies: { [hidden]: ["4"] }, access: "public" }, new Set([open]));
  assert.deepEqual(result, { nodes: { [open]: 1 }, diagnostics: {}, published: [open], configuredFamilies: {}, access: "public" });
  assert.equal(readSession("other=unrelated; " + cookie), cookie);
  assert.equal(readSession("monitor_session=forged"), null);
});

test("companion authenticates against the hub and gates publications and writes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "blackwhite-observatory-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = "https://monitor.example.test";
  let allowPublic = true, epoch = Date.now();
  const server = await createObservatory({
    hub: origin,
    origin,
    storageDir: dir,
    now: () => epoch,
    fetcher(url, { headers }) {
      const admin = headers.Cookie === cookie;
      if (url.pathname === "/api/me") return Response.json({ authed: admin });
      if (!admin && !allowPublic) return new Response(null, { status: 401 });
      return Response.json({ admin, nodes: admin ? [fixture, { ...fixture, id: 57, public: false }] : [fixture] });
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port + "/blackwhite-observatory";
  const capabilities = await fetch(base + "/v3/capabilities");
  assert.equal(capabilities.status, 401);
  const admin = await fetch(base + "/v3/capabilities", { headers: { Cookie: cookie } });
  assert.equal(admin.status, 200);
  assert((await admin.json()).features.includes("rounds"));
  const issue = "/v2/nodes/" + hidden + "/token";
  assert.equal((await fetch(base + issue, { method: "POST", headers: { Cookie: cookie, Origin: "https://invalid.example" } })).status, 403);
  epoch += 6000;
  const issued = await fetch(base + issue, { method: "POST", headers: { Cookie: cookie, Origin: origin } });
  assert.equal(issued.status, 201);
  const worker = await issued.json();
  assert.match(worker.token, /^[a-f0-9]{64}$/);
  const endpoint = base + "/v2/workers/node/" + hidden + "/verify";
  const rejected = await fetch(endpoint, { method: "POST" });
  assert.equal(rejected.status, 401);
  const verify = await fetch(endpoint, { method: "POST", headers: { Authorization: "Bearer " + worker.token }, body: "{}" });
  assert.equal(verify.status, 200);
  const published = await fetch(base + "/v3/public/routes");
  assert.equal(published.status, 200);
  assert.equal((await published.json()).access, "public");
  allowPublic = false;
  assert.equal((await fetch(base + "/v3/public/routes")).status, 401);
});
