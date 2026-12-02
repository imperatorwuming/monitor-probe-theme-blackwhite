import { date, decimal } from "./data.js";

const colors = ["#379a76", "#7785df", "#cc854a", "#c36da0", "#7092a1", "#ba704f", "#5a9299", "#b3933b"];

export function renderChart(element, { series, unit = "", low = 0, high, start, end }) {
  const canvas = element.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const bounds = canvas.getBoundingClientRect();
  const w = Math.max(250, bounds.width);
  const h = bounds.height;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  ctx.scale(ratio, ratio);
  const css = getComputedStyle(element);
  const stroke = css.getPropertyValue("--line").trim();
  const ink = css.getPropertyValue("--muted").trim();
  const x0 = 56, x1 = w - 18, y0 = 16, y1 = h - 31;
  let peak = -Infinity;
  for (const entry of series) for (const point of entry.points) {
    if (Number.isFinite(point.value)) peak = Math.max(peak, point.value);
  }
  if (!Number.isFinite(peak)) return;
  const maximum = high ?? Math.max(low + 1, peak) * 1.08;
  const x = (time) => x0 + (time - start) / Math.max(1, end - start) * (x1 - x0);
  const y = (value) => y1 - (value - low) / Math.max(1, maximum - low) * (y1 - y0);
  ctx.font = "11px system-ui";
  ctx.fillStyle = ink;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const value = low + (maximum - low) * i / 4;
    const yy = y(value);
    ctx.textAlign = "right";
    ctx.fillText(decimal(value) + unit, x0 - 8, yy + 4);
    ctx.beginPath();
    ctx.moveTo(x0, yy);
    ctx.lineTo(x1, yy);
    ctx.stroke();
  }
  const time = new Intl.DateTimeFormat("zh-CN", { ...(end - start > 86_400_000 ? { month: "numeric", day: "numeric" } : {}), hour: "2-digit", minute: "2-digit" });
  ctx.textAlign = "center";
  for (let i = 0; i <= 4; i++) {
    const t = start + (end - start) * i / 4;
    const labelX = Math.min(w - 30, Math.max(30, x(t)));
    ctx.fillText(time.format(t), labelX, h - 9);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0 - 4, x1 - x0 + 2, y1 - y0 + 8);
  ctx.clip();
  series.forEach((entry, index) => {
    const color = colors[index % colors.length];
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    let previous;
    for (const point of entry.points) {
      if (!Number.isFinite(point.value)) { previous = undefined; continue; }
      if (!previous || point.time - previous.time > entry.step * 1750) {
        ctx.moveTo(x(point.time), y(point.value));
        ctx.lineTo(x(point.time) + 1, y(point.value));
      } else ctx.lineTo(x(point.time), y(point.value));
      previous = point;
    }
    ctx.stroke();
  });
  ctx.restore();

  const tooltip = element.querySelector("[data-hover]");
  canvas.onpointermove = (event) => {
    const t = start + (event.offsetX - x0) / (x1 - x0) * (end - start);
    const stats = series.flatMap((entry) => {
      const match = closest(entry.points, t);
      return match && Number.isFinite(match.value) && Math.abs(match.time - t) <= entry.step * 1500 ?
        [`${entry.label} ${decimal(match.value)}${unit}`] : [];
    });
    tooltip.hidden = !stats.length;
    tooltip.textContent = `${date(t)} · ${stats.join(" / ")}`;
  };
  canvas.onpointerleave = () => { tooltip.hidden = true; };
}

function closest(points, target) {
  let left = 0, right = points.length;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (points[mid].time < target) left = mid + 1;
    else right = mid;
  }
  if (!left) return points[0];
  if (left === points.length) return points.at(-1);
  return target - points[left - 1].time <= points[left].time - target ? points[left - 1] : points[left];
}

export function legend(series) {
  return series.map((entry, index) => ({ label: entry.label, color: colors[index % colors.length] }));
}
