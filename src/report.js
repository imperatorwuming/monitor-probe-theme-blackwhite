import { bytes, date, decimal, finite, pct, text, trafficHistory } from "./data.js";

export function reportData(node, history, window) {
  const duration = (window.last - window.first) / 1000;
  const traffic = trafficHistory(history);
  const metrics = [
    ["CPU", "cpu", "%"], ["内存", "ram", "B"], ["磁盘", "disk", "B"], ["交换分区", "swap", "B"],
    ["下载速率", "rx", "B/s"], ["上传速率", "tx", "B/s"], ["TCP 连接", "tcp", ""],
    ["UDP 套接字", "udp", ""], ["进程数", "procs", ""],
  ].flatMap(([label, field, unit]) => {
    const found = history.metrics.filter((row) => finite(row[field]) !== null);
    if (!found.length) return [];
    const weight = found.reduce((total, row) => total + row.seconds, 0);
    const avg = found.reduce((total, row) => total + row[field] * (weight ? row.seconds : 1), 0) / (weight || found.length);
    return [{ label, field, unit, avg, max: Math.max(...found.map((row) => row[field])), buckets: found.length, coverage: duration > 0 && weight > 0 ? Math.min(100, weight / duration * 100) : null }];
  });
  const probes = history.probes.map((probe) => {
    const rtt = probe.samples.flatMap((sample) => sample.rtt === null ? [] : [sample.rtt]);
    return {
      label: probe.label, buckets: probe.samples.length,
      average: rtt.length ? rtt.reduce((total, value) => total + value, 0) / rtt.length : null,
      loss: probe.loss,
      bucketLoss: probe.samples.reduce((total, point) => total + point.loss, 0) / probe.samples.length,
    };
  });
  return {
    node: {
      name: node.name, country: node.country, group: node.group, cpu: node.cpuName, os: node.os,
      ram: node.mem, disk: node.disk, price: node.price, currency: node.currency,
      expires: node.expiresAt, quota: node.quota, quotaUsed: node.quotaUsed, quotaBase: node.base,
    },
    window, step: history.step, metrics, probes,
    series: history.metrics, pingSeries: history.probes,
    traffic: { ...traffic, coverage: duration > 0 && traffic.seconds > 0 ? Math.min(100, traffic.seconds / duration * 100) : null },
  };
}

const cell = (value) => `<td>${text(value)}</td>`;
function table(headers, rows) {
  if (!rows.length) return '<p class="notice">该时段无可用采样。</p>';
  return `<div class="table-scroll"><table><thead><tr>${headers.map((value) => `<th scope="col">${text(value)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map(cell).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const metricValue = (value, unit) => {
  if (!Number.isFinite(value)) return "—";
  if (unit === "B" || unit === "B/s") return bytes(value) + (unit === "B/s" ? "/s" : "");
  return decimal(value) + unit;
};

export function reportContent(report, charts = []) {
  const node = report.node;
  const chartMarkup = charts.map(({ label, image }) => `<figure><figcaption>${text(label)}</figcaption><img src="${text(image)}" alt="${text(label)}"></figure>`).join("");
  return `<header class="report-intro"><p>BlackWhite / 节点报告</p><h1>${text(node.name)}</h1>
      <p>${text(date(report.window.first))} – ${text(date(report.window.last))}</p></header>
    <section><h2>资源与采集覆盖</h2>
      ${table(["指标", "均值", "最高返回值", "采样桶", "覆盖率"], report.metrics.map((entry) => [
        entry.label, metricValue(entry.avg, entry.unit), metricValue(entry.max, entry.unit), entry.buckets, pct(entry.coverage),
      ]))}
      ${chartMarkup}
    </section>
    <section><h2>延迟与丢包</h2>
      ${table(["监控任务", "分桶延迟均值", "丢包率", "采样桶"], report.probes.map((probe) => [
        probe.label, metricValue(probe.average, " ms"), probe.loss === null ? `约 ${pct(probe.bucketLoss)}` : pct(probe.loss), probe.buckets,
      ]))}
    </section>
    <section><h2>流量与账单</h2>
      ${table(["项目", "记录"], [
        ["区间下载估算", report.traffic.seconds ? bytes(report.traffic.rx) : "—"],
        ["区间上传估算", report.traffic.seconds ? bytes(report.traffic.tx) : "—"],
        ["流量观测覆盖", pct(report.traffic.coverage)],
        ["当前计费周期", node.quota > 0 ? `${bytes(node.quotaUsed, node.quotaBase)} / ${bytes(node.quota, node.quotaBase)}` : "无限额"],
        ["续费价格", node.price === null ? "—" : `${decimal(node.price)} ${node.currency}`],
        ["到期日期", node.expires || "—"],
      ])}
    </section>
    <section><h2>统计口径</h2><p>每个历史桶覆盖 ${report.step} 秒。流量按分桶速率和实测分钟估算。延迟使用监控中心返回的桶中位数，丢包缺少区间汇总时使用各桶比例的均值。采集覆盖由有记录的分钟数计算。</p></section>`;
}

export function offlineReport(report, charts) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
    <title>${text(report.node.name)} · BlackWhite</title>
    <style>body{margin:auto;max-width:960px;padding:24px;font:15px/1.6 system-ui;color:#151b17}section{margin-top:30px}h1{margin:0;font-size:2.5rem}img{max-width:100%;background:#fff}figure{margin:1em 0}table{border-collapse:collapse;width:100%;text-align:left}th,td{border-bottom:1px solid #ccc;padding:.55em .85em}th{background:#f0f2f0}.table-scroll{overflow:auto}@media print{th{background:none}thead{display:table-header-group}figure,tr{break-inside:avoid}}</style>
    <body>${reportContent(report, charts)}</body></html>`;
}
