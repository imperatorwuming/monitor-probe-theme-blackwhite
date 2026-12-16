const path = require("path"), fs = require("fs");
const { UUID } = require("./model.js");
const { jsonState } = require("./json-state.js");

const DIAGNOSTICS = ["ip-quality", "media-unlock"];
const DIAGNOSTIC_TOOLS = ["bash", "curl", "jq", "python3", "bc", "dig"];
const SECTIONS = ["traffic-reset", ...DIAGNOSTICS];
const PROVIDERS = ["IPinfo", "ipregistry", "ipapi", "IP2Location", "AbuseIPDB"];
const RISK_PROVIDERS = ["IP2Location", "Scamalytics", "ipapi", "AbuseIPDB"];
const AI_SERVICES = ["Claude", "Gemini", "MetaAI"];
const DIRECT_SERVICES = [...AI_SERVICES, "Spotify", "InstagramAudio"];
const WEB_RULES = ["network", "timeout", "oversize", "dns-error", "family", "rate-limit", "server-error",
  "http-451", "cf-header", "unexpected-http", "challenge-title", "forbidden", "no-signal"];
const SERVICE_RULES = {
  Claude: ["geo-redirect", "geo-page", "claude-login"],
  Gemini: ["gemini-on", "gemini-off", "gemini-conflict", "gemini-app", "page-region"],
  MetaAI: ["geo-page", "meta-challenge", "meta-app"],
};
const SCRIPT_SERVICES = ["TikTok", "DisneyPlus", "Netflix", "Youtube", "AmazonPrimeVideo", "Reddit", "ChatGPT",
  "Meta", "InstagramAudio", "Spotify"];
const SERVICES = [...new Set([...SCRIPT_SERVICES, ...DIRECT_SERVICES])];
const TYPES = ["isp", "line-isp", "hosting", "business", "education", "government", "banking",
  "organization", "military", "library", "cdn", "mobile-isp", "web-spider", "reserved", "other"];
const STATUSES = ["unlocked", "blocked", "partial", "unsupported"];
const object = value => value && typeof value === "object" && !Array.isArray(value);
const score = value => typeof value === "string" && /^\d{1,3}(?:\.\d{1,4})?%?$/.test(value);
const region = value => typeof value === "string" && /^[A-Z]{2}$/.test(value);
function webField(name, row, field, value) {
  if (name === "Claude" || name === "MetaAI") {
    if (field === "api") return ["failed", "unconfirmed", "auth-required"].includes(value) &&
      (value !== "auth-required" || row.apiHttpStatus === 401);
    if (field === "apiHttpStatus") return !!row.api && Number.isInteger(value) && value >= 100 && value <= 599;
    if (field === "browser") return ["restricted", "rate-limited", "challenge", "composer", "login", "unknown",
      "error", "timeout", "low-memory", "missing", "no-family"].includes(value);
  }
  if (field === "rule") return WEB_RULES.includes(value) || SERVICE_RULES[name].includes(value);
  if (field === "httpStatus") return Number.isInteger(value) && value >= 100 && value <= 599;
  if (!region(row.region)) return false;
  if (field === "regionSource") return name === "Claude" ? value === "claude-trace"
    : value === "page" || (name === "Gemini" && value === "region-restriction");
  if (name === "MetaAI") return false;
  if (field === "policyDate") return !!row.policy && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return field === "policy" && !!row.policyDate && (["supported", "unlisted"].includes(value) ||
    (name === "Gemini" && row.region === "CN" && value === "workspace") ||
    (name === "Claude" && row.region === "UA" && value === "subregion"));
}

function mediaRow(row, name, source) {
  if (!object(row)) return false;
  const ai = AI_SERVICES.includes(name) && (!source || source === "service");
  const status = row.status;
  if (!(STATUSES.includes(status) ||
    ((ai || source) && ["failed", "unknown"].includes(status)) ||
    ((DIRECT_SERVICES.includes(name) || name === "Meta") && status === "region" && region(row.region)) ||
    (ai && ["reachable", "challenge", "denied", "restricted", "rate-limited", "unavailable"].includes(status)) ||
    (!source && name === "Claude" && status === "region-supported" && region(row.region)) ||
    (!source && ["Claude", "MetaAI"].includes(name) && status === "api-reachable") ||
    (!source && status === "conditional" && ((name === "Gemini" && row.region === "CN") ||
      (name === "Claude" && row.region === "UA"))))) return false;
  return Object.entries(row).every(([field, item]) => {
    if (field === "status") return true;
    if (field === "region") return region(item);
    if (field === "mode") return ["native", "dns"].includes(item) && status !== "region" &&
      (!ai || ["reachable", "unlocked", "partial"].includes(status));
    return ai && source === "service" && !!row.rule && webField(name, row, field, item);
  });
}

function validateDiagnostics(data, kind) {
  if (!DIAGNOSTICS.includes(kind)) return;
  const ip = kind === "ip-quality", rows = data[ip ? "providers" : "services"];
  if (data.ipLocation !== undefined && (!ip || !object(data.ipLocation) || !Object.keys(data.ipLocation).length ||
      Object.entries(data.ipLocation).some(([field, value]) => !["used", "registered"].includes(field) || !region(value))))
    throw new Error("IP 地区格式无效");
  if (data.riskScores !== undefined && (!ip || !object(data.riskScores) ||
      Object.entries(data.riskScores).some(([name, value]) => !RISK_PROVIDERS.includes(name) || !score(value))))
    throw new Error("风险评分格式无效");
  if ((data.ipMode !== undefined && (!ip || !["full", "lite"].includes(data.ipMode))) ||
      (data.dbIpScore !== undefined && (!ip || !["0", "50", "100"].includes(data.dbIpScore))))
    throw new Error("IP 质量覆盖格式无效");
  if (data.mediaEvidence !== undefined && (ip || !object(data.mediaEvidence) ||
      Object.entries(data.mediaEvidence).some(([name, checks]) => !SERVICES.includes(name) || !object(checks) ||
        !Object.keys(checks).length || Object.entries(checks).some(([source, row]) =>
          !(["ipQuality", "regionRestriction"].includes(source) || (source === "service" && DIRECT_SERVICES.includes(name)) ||
            (source === "mihomoQuality" && SCRIPT_SERVICES.includes(name))) ||
          !mediaRow(row, name, source)))))
    throw new Error("解锁判定依据格式无效");
  if (rows === undefined && data.state === "failed") return;
  const keys = ip ? PROVIDERS : SERVICES;
  if (!object(rows) || (!Object.keys(rows).length && (!ip || (!Object.keys(data.riskScores || {}).length && data.dbIpScore === undefined && !data.ipLocation))) || Object.entries(rows).some(([key, value]) =>
    !keys.includes(key) || !object(value) || (ip
      ? !Object.keys(value).length || Object.entries(value).some(([field, item]) =>
        field === "score" ? !score(item) : !["usage", "company"].includes(field) || !TYPES.includes(item))
      : !mediaRow(value, key)))) {
    throw new Error("主页检测结果格式无效");
  }
}

function resetCycle(value, now = Date.now()) {
  if (!object(value)) return null;
  const { day, elapsed, total, nextAt } = value;
  if (![day, elapsed, total, nextAt].every(Number.isSafeInteger) ||
    day < 1 || day > 31 || total < 28 || total > 31 || elapsed < 0 || elapsed >= total ||
    nextAt <= now || nextAt - now > 32 * 86400000) return null;
  return { day, elapsed, total, nextAt };
}

function youtubeRegion(row, evidence) {
  const check = evidence?.Youtube?.regionRestriction;
  return row?.status === "blocked" && !row.region && check?.status === "blocked" && check.region === "CN" ? "CN" : row?.region;
}

function publicService(name, row, evidence) {
  const result = { status: row.status, region: name === "Youtube" ? youtubeRegion(row, evidence) : row.region, mode: row.mode };
  const check = evidence?.[name]?.service;
  if (AI_SERVICES.includes(name) && check?.rule) {
    const { status, rule, httpStatus, regionSource, policy, policyDate, api, apiHttpStatus, browser } = check;
    result.check = { status, rule, httpStatus, regionSource, policy, policyDate, api, apiHttpStatus, browser };
  }
  return result;
}

function homeDiagnosticsStore(root, isMissingFile) {
  const directory = path.join(root, "home-diagnostics");
  fs.mkdirSync(directory, { recursive: true });
  const files = new Map();
  function file(uuid) {
    if (!UUID.test(uuid)) throw new Error("节点 UUID 无效");
    if (!files.has(uuid)) {
      files.set(uuid, jsonState(path.join(directory, uuid + ".json"), isMissingFile, () => ({})));
      if (files.size > 2048) files.delete(files.keys().next().value);
    }
    return files.get(uuid);
  }

  function observe(job, result) {
    const { operation: kind, options, completedAt: at, data } = result;
    const family = options?.family;
    if (!DIAGNOSTICS.includes(kind) || !["4", "6"].includes(family) ||
        !["ok", "partial", "failed"].includes(data?.state)) return;
    const ip = kind === "ip-quality", field = ip ? "providers" : "services";
    const store = file(result.nodeUuid), all = store.read();
    const families = all[kind] || {}, current = families[family];
    const order = job.plannedAt || job.queuedAt || Date.parse(at);
    if (current && (current.order > order || (current.order === order && current.at >= at))) return;
    // Strictly project only the bounded fields, even for internal failures.
    const rows = {};
    try {
      validateDiagnostics(data, kind);
      if (data.state !== "failed") {
        for (const [name, value] of Object.entries(data[field])) rows[name] = ip
          ? { usage: value.usage, company: value.company, score: value.score }
          : publicService(name, value, data.mediaEvidence);
      }
    } catch (_error) { return; }
    const risk = ip && data.state !== "failed"
      ? { riskScores: data.riskScores, ipMode: data.ipMode, dbIpScore: data.dbIpScore,
          ipLocation: data.ipLocation && { used: data.ipLocation.used, registered: data.ipLocation.registered } } : {};
    store.write({ ...all, [kind]: { ...families, [family]: { at, state: data.state, order, [field]: rows, ...risk } } });
  }

  function recoverYoutube(uuid, findEvidence) {
    const store = file(uuid), all = store.read(), families = all["media-unlock"];
    const updated = { ...families };
    for (const [family, snapshot] of Object.entries(updated)) {
      const row = snapshot.services?.Youtube;
      if (row?.status !== "blocked" || row.region) continue;
      const region = youtubeRegion(row, findEvidence(uuid, family, snapshot.order, snapshot.at));
      if (region) updated[family] = { ...snapshot, services: { ...snapshot.services, Youtube: { ...row, region } } };
    }
    if (Object.keys(updated).some(family => updated[family] !== families[family])) {
      store.write({ ...all, "media-unlock": updated });
    }
  }

  function summary(settings, workers, visible, display) {
    const nodes = {};
    for (const section of SECTIONS) {
      if (display?.[section] === false) continue;
      for (const uuid of settings?.[section] || []) {
        if (!visible.has(uuid)) continue;
        const node = nodes[uuid] ||= {};
        if (section === "traffic-reset") {
          const worker = workers["node:" + uuid];
          node[section] = worker && Date.now() - worker.seenAt < 90000 ? resetCycle(worker.trafficReset) : null;
          continue;
        }
        let families;
        try { families = file(uuid).read()[section] || {}; }
        catch (_error) { families = {}; }
        const keys = ["4", "6"].filter(family => families[family]);
        node[section] = Object.fromEntries(keys.map(family => {
          const { order: _order, ...value } = families[family];
          return [family, value];
        }));
      }
    }
    return nodes;
  }
  return { observe, recoverYoutube, summary };
}
module.exports = { DIAGNOSTICS, DIAGNOSTIC_TOOLS, SECTIONS, validateDiagnostics, resetCycle, homeDiagnosticsStore };
