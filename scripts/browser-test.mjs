import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const url = process.env.MONITOR_TEST_URL ?? "http://127.0.0.1:19871";
const nodeName = process.env.MONITOR_TEST_NODE ?? "Tokyo Core";
const otherName = process.env.MONITOR_TEST_OTHER_NODE ?? "Frankfurt Edge";
const nodeId = process.env.MONITOR_TEST_NODE_ID ?? "1";
const otherId = process.env.MONITOR_TEST_OTHER_NODE_ID ?? "2";
const adminCookieFile = process.env.MONITOR_TEST_COOKIE_FILE;
const pingName = process.env.MONITOR_TEST_PING ?? "电信 IPv4";
const privateName = process.env.MONITOR_TEST_PRIVATE_NODE ?? "Private Fixture";
const nodeWire = "00000000-0000-4000-8000-" + Number(nodeId).toString(16).padStart(12, "0");
const browser = await chromium.launch({
  ...(process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {}),
  args: ["--enable-unsafe-swiftshader"],
});
const errors = [];
const appearances = [
  "system", "light", "dark", "luminous", "cupertino", "cupertino-dark",
  "aurora", "cupertino-dense", "crystal-light", "crystal-dark",
];
const allowed = /^\/api\/(?:me|nodes(?:\/\d+\/metrics)?|ws|themes\/blackwhite\/config)$/;

function watch(page) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const { pathname, origin } = new URL(request.url());
    if (pathname.startsWith("/api/") && (origin !== new URL(url).origin || !allowed.test(pathname))) {
      errors.push(`Unexpected theme endpoint: ${request.method()} ${pathname}`);
    }
  });
}

async function showNode(page, name = nodeName) {
  await expect(page.getByRole("link", { name: new RegExp(name) }).first()).toBeVisible({ timeout: 15_000 });
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1560, height: 1000 }, reducedMotion: "reduce" });
  await desktop.addInitScript(() => { if (self === top) localStorage.setItem("blackwhite:appearance", '"light"'); });
  const page = await desktop.newPage();
  watch(page);
  await page.goto(url);
  await showNode(page);
  await showNode(page, otherName);
  await expect(page.getByText(privateName, { exact: true })).toHaveCount(0);
  if (process.env.MONITOR_TEST_LIVE) {
    const nextFrame = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No live WebSocket snapshot")), 10_000);
      page.on("websocket", (socket) => {
        if (!socket.url().endsWith("/api/ws")) return;
        socket.on("framereceived", ({ payload }) => {
          if (!JSON.parse(String(payload)).nodes.some((node) => node.online && node.metrics)) return;
          clearTimeout(timer);
          resolve();
        });
      });
    });
    await page.reload();
    await nextFrame;
  }
  const search = page.getByRole("searchbox", { name: "搜索 VPS", exact: true }).or(page.getByRole("textbox", { name: "搜索 VPS", exact: true }));
  await search.fill(nodeName);
  await expect(page.getByRole("link", { name: new RegExp(otherName) })).toHaveCount(0);
  await search.clear();
  await showNode(page, otherName);

  await page.goto(`${url}/node/${nodeId}?tab=ping`);
  await expect(page.locator(".instance-chart-stage .uplot").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(pingName, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "流量", exact: true }).click();
  await expect(page.getByText("上行用量", { exact: true })).toBeVisible({ timeout: 15_000 });

  await page.goto(`${url}/compare?nodes=${nodeId},${otherId}&metric=cpu&hours=6&tab=trend`);
  await expect(page.locator(".uplot").first()).toBeVisible({ timeout: 20_000 });

  await page.goto(`${url}/node/${nodeId}/report`);
  await page.getByRole("button", { name: "全部历史", exact: true }).click();
  await page.getByRole("button", { name: "生成全面报告" }).click();
  const report = page.frameLocator("iframe.instance-report-frame");
  await expect(report.getByRole("heading", { name: "VPS 运行与网络体验报告" })).toBeVisible({ timeout: 20_000 });
  const reportData = JSON.parse(await report.locator("#report-data").textContent());
  assert(reportData.pings.some(({ name, points }) => name === pingName && points.length));
  assert(reportData.metrics.some(({ key, points }) => key === "cpu" && points.length));
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载含图片 HTML", exact: true }).click();
  assert.match((await download).suggestedFilename(), /\.html$/);

  const fallback = await desktop.newPage();
  watch(fallback);
  await fallback.routeWebSocket("**/api/ws", (socket) => socket.close());
  await fallback.goto(url);
  await showNode(fallback);

  for (const appearance of appearances) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await context.addInitScript((value) => { if (self === top) localStorage.setItem("blackwhite:appearance", JSON.stringify(value)); }, appearance);
    const mobile = await context.newPage();
    watch(mobile);
    await mobile.goto(url);
    await showNode(mobile);
    assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), `Mobile overflow in ${appearance}`);
    await context.close();
  }

  if (process.env.MONITOR_TEST_PREVIEW) {
    const preview = await browser.newContext({ viewport: { width: 1500, height: 980 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    await preview.addInitScript(() => { if (self === top) localStorage.setItem("blackwhite:appearance", '"crystal-light"'); });
    const image = await preview.newPage();
    watch(image);
    await image.goto(url);
    await expect(image.locator(`[data-node="${nodeWire}"] .crystal-network`)).toBeVisible({ timeout: 20_000 });
    await image.screenshot({ path: process.env.MONITOR_TEST_PREVIEW, animations: "disabled" });
    await preview.close();
  }

  if (adminCookieFile) {
    const [name, ...values] = (await readFile(adminCookieFile, "utf8")).trim().split("=");
    const admin = await browser.newContext();
    await admin.addCookies([{ name, value: values.join("="), url }]);
    const publicPage = await admin.newPage();
    watch(publicPage);
    await publicPage.goto(url);
    await showNode(publicPage, privateName);
    const panel = await admin.newPage();
    watch(panel);
    const endpoint = `${url}/api/themes/blackwhite/config`;
    const before = await (await admin.request.get(endpoint)).json();
    const settingsUrl = `${url}/?view=theme-manage`;
    try {
      await panel.goto(settingsUrl);
      const appearance = panel.locator('label.studio-visual-choice').filter({ hasText: "晶透 · 暗色" }).locator("input");
      await appearance.check();
      const [response] = await Promise.all([
        panel.waitForResponse((response) => response.url() === endpoint && response.request().method() === "PUT"),
        panel.getByRole("button", { name: "保存设置" }).click(),
      ]);
      assert.equal(response.status(), 204);
      assert.equal((await (await admin.request.get(endpoint)).json()).defaultAppearance, "crystal-dark");
    } finally {
      const response = await admin.request.put(endpoint, { data: before, headers: { Origin: url } });
      assert.equal(response.status(), 204);
    }
    await admin.close();
  }
  assert.deepEqual(errors, []);
  console.log("Browser: home, search, WebSocket/fallback, Ping, traffic, comparison, report export, all appearances, mobile, and access checks passed");
} finally {
  await browser.close();
}
