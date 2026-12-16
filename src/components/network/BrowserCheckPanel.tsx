import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { saveBrowserChecks, type ReportCatalog } from "@/services/reportObservatory";
import { matchesNodeSearch } from "@/utils/nodeSearch";

export function BrowserCheckPanel({ catalog }: { catalog: ReportCatalog }) {
  const cache = useQueryClient();
  const [draft, setDraft] = useState<{ nodes: Set<string>; revision: number }>();
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  if (!catalog.features.includes("browser-check")) return <p role="status">更新 BlackWhite 网络观测服务后可按 VPS 配置浏览器检测。</p>;

  const saved = new Set(catalog.browserCheckNodes);
  const selected = draft?.nodes ?? saved;
  const nodes = catalog.inventory.filter(node => matchesNodeSearch(search, node.name, node.group, node.uuid, node.ip));
  const checked = catalog.inventory.filter(node => selected.has(node.uuid));
  const changed = catalog.inventory.some(node => saved.has(node.uuid) !== selected.has(node.uuid));

  function edit(nodes: Set<string>) {
    setMessage("");
    setDraft({ nodes, revision: draft?.revision ?? catalog.revision });
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setMessage("");
    try {
      await saveBrowserChecks(checked.map(node => node.uuid), draft.revision);
      await cache.invalidateQueries({ queryKey: ["report-catalog"] });
      setDraft(undefined);
      setMessage("已保存，从下一次领取解锁任务起生效");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return <div className="network-form">
    <p>默认关闭。勾选的 VPS 在「流媒体和AI解锁检测」无法确认 Claude 或 Meta AI 网页状态时，才会启动临时浏览器复核。仅检查公开页面，不登录或发送对话。</p>
    <p className="report-caption">需在 VPS 预装 Chromium 或 Google Chrome。检测会增加内存和时间开销，浏览器不可用时保留轻量检测结果。下方显示最近一次心跳上报的环境。</p>
    <label>搜索 VPS（已开启 {checked.length} 台）<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
    {nodes.length ? <div className="home-speeds-publish-nodes">
      {nodes.map(node => {
        const support = catalog.browserCheckSupport[node.uuid];
        return <label key={node.uuid}>
          <input type="checkbox" checked={selected.has(node.uuid)} disabled={saving} onChange={event => {
            const next = new Set(selected);
            if (event.target.checked) next.add(node.uuid);
            else next.delete(node.uuid);
            edit(next);
          }} />
          <span>{node.name || node.uuid}<small>{support === undefined ? "能力未上报，请检查探测器" : support ? "已发现浏览器" : "未发现浏览器"}</small></span>
        </label>;
      })}
    </div> : <p>没有匹配的 VPS。</p>}
    <div className="network-actions">
      <button type="button" disabled={saving || !checked.length} onClick={() => edit(new Set())}>全部关闭</button>
      <button type="button" disabled={saving || !draft} onClick={() => { setDraft(undefined); setMessage(""); }}>撤销更改</button>
      <button type="button" disabled={saving || !changed} onClick={() => void save()}>保存浏览器检测设置</button>
    </div>
    {message && <p role="status">{message}</p>}
  </div>;
}
