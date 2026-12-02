import { observationIdentity } from "./shared-identity.mjs";

export function readSession(value) {
  const token = typeof value === "string" && /(?:^|;\s*)monitor_session=([a-f\d]{64})(?:;|$)/i.exec(value.trim());
  return token ? "monitor_session=" + token[1] : null;
}

export function monitorInventory(body) {
  if (!Array.isArray(body?.nodes)) throw new Error("监控中心节点清单格式有误");
  const admin = body.admin === true;
  return body.nodes.flatMap((node) => {
    const uuid = observationIdentity(node?.id);
    if (!uuid || (!admin && node.public !== true)) return [];
    const addresses = admin && Array.isArray(node.addresses)
      ? node.addresses.map((item) => typeof item?.address === "string" ? item.address : "").filter(Boolean) : [];
    return [{
      uuid,
      name: typeof node.name === "string" ? node.name : String(node.id),
      group: typeof node.group === "string" ? node.group : "",
      hidden: node.public !== true,
      ip: admin ? addresses.find((address) => !address.includes(":")) ?? node.ipv4 ?? "" : "",
      ipv6: admin ? addresses.find((address) => address.includes(":")) ?? node.ipv6 ?? "" : "",
    }];
  });
}

export function redactPublished(payload, visible) {
  const result = { ...payload };
  for (const key of ["nodes", "configuredFamilies", "diagnostics", "quickFamilies"]) {
    if (result[key]) result[key] = Object.fromEntries(Object.entries(result[key]).filter(([id]) => visible.has(id)));
  }
  if (Array.isArray(result.published)) result.published = result.published.filter((id) => visible.has(id));
  return result;
}
