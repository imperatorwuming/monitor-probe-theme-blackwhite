import { z } from "zod";

export const diagnosticModules = ["ip-quality", "media-unlock"] as const;
export const diagnosticSections = ["traffic-reset", "ip-capability"] as const;
export type DiagnosticSection = typeof diagnosticSections[number];
export const IP_PROVIDERS = ["IPinfo", "ipregistry", "ipapi", "IP2Location", "AbuseIPDB"] as const;
export const RISK_PROVIDERS = ["IP2Location", "Scamalytics", "ipapi", "AbuseIPDB"] as const;
export const MEDIA_SERVICES = {
  TikTok: "TikTok",
  DisneyPlus: "Disney+",
  Netflix: "Netflix",
  Youtube: "YouTube",
  AmazonPrimeVideo: "Prime Video",
  Reddit: "Reddit",
  ChatGPT: "ChatGPT",
  Claude: "Claude",
  Gemini: "Gemini",
  Meta: "Meta",
  MetaAI: "Meta AI",
  Spotify: "Spotify",
  InstagramAudio: "IGAudio",
} as const;
export type MediaName = keyof typeof MEDIA_SERVICES;
const country = z.string().regex(/^[A-Z]{2}$/);
export const ipLocationSchema = z.object({ registered: country.optional(), used: country.optional() });
export function ipLocationType(location?: z.infer<typeof ipLocationSchema>) {
  if (!location?.registered || !location.used) return "未知";
  return location.registered === location.used ? "原生IP" : "广播IP";
}

const ipType = z.enum(["isp", "line-isp", "hosting", "business", "education", "government", "banking",
  "organization", "military", "library", "cdn", "mobile-isp", "web-spider", "reserved", "other"]);
const score = z.string().regex(/^\d{1,3}(?:\.\d{1,4})?%?$/);
const ipRow = z.object({
  usage: ipType.optional(),
  company: ipType.optional(),
  score: score.optional(),
});
const mediaFields = {
  region: country.optional(),
  mode: z.enum(["native", "dns"]).optional(),
};
const mediaStates = ["unlocked", "blocked", "partial", "unsupported", "region", "reachable", "challenge", "denied",
  "region-supported", "api-reachable", "restricted", "conditional", "rate-limited", "unavailable", "failed", "unknown"] as const;
const mediaNames = z.enum(Object.keys(MEDIA_SERVICES) as [MediaName, ...MediaName[]]);
const mediaRule = z.enum([
  "network", "timeout", "oversize", "dns-error", "family", "rate-limit", "server-error", "http-451",
  "cf-header", "unexpected-http", "challenge-title", "forbidden", "no-signal", "geo-redirect", "geo-page",
  "claude-login", "meta-app", "meta-challenge", "gemini-on", "gemini-off", "gemini-conflict", "gemini-app", "page-region",
]);
const mediaCheck = z.object({
  ...mediaFields, status: z.enum(mediaStates),
  httpStatus: z.number().int().min(100).max(599).optional(),
  api: z.enum(["failed", "unconfirmed", "auth-required"]).optional(),
  apiHttpStatus: z.number().int().min(100).max(599).optional(),
  browser: z.enum(["restricted", "rate-limited", "challenge", "composer", "login", "unknown", "error", "timeout",
    "low-memory", "missing", "no-family"]).optional(),
  rule: mediaRule.optional(),
  policy: z.enum(["supported", "unlisted", "workspace", "subregion"]).optional(),
  regionSource: z.enum(["claude-trace", "page", "region-restriction"]).optional(),
  policyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const mediaRow = z.object({ ...mediaFields, status: z.enum(mediaStates), check: mediaCheck.optional() });
export type MediaCheck = z.infer<typeof mediaCheck>;
export type MediaRow = z.infer<typeof mediaRow>;
export const dbIpScoreSchema = z.enum(["0", "50", "100"]);
export const mediaEvidenceSchema = z.partialRecord(mediaNames, z.object({
  mihomoQuality: mediaCheck.optional(),
  ipQuality: mediaCheck.optional(),
  regionRestriction: mediaCheck.optional(),
  service: mediaCheck.optional(),
}));
const snapshot = {
  at: z.string().datetime(),
  state: z.enum(["ok", "partial", "failed"]),
};
export const ipProvidersSchema = z.partialRecord(z.enum(IP_PROVIDERS), ipRow);
export const riskScoresSchema = z.partialRecord(z.enum(RISK_PROVIDERS), score);
export const mediaServicesSchema = z.partialRecord(mediaNames, mediaRow);
const ipSnapshot = z.object({ ...snapshot, providers: ipProvidersSchema, riskScores: riskScoresSchema.optional(),
  ipMode: z.enum(["full", "lite"]).optional(), dbIpScore: dbIpScoreSchema.optional(), ipLocation: ipLocationSchema.optional() });
const mediaSnapshot = z.object({ ...snapshot, services: mediaServicesSchema });

export const diagnosticNodesSchema = z.record(z.string(), z.object({
  "traffic-reset": z.object({
    day: z.number().int().min(1).max(31),
    elapsed: z.number().int().nonnegative(),
    total: z.number().int().min(28).max(31),
    nextAt: z.number().int().positive(),
  }).nullable().optional(),
  "ip-quality": z.object({ "4": ipSnapshot.optional(), "6": ipSnapshot.optional() }).optional(),
  "media-unlock": z.object({ "4": mediaSnapshot.optional(), "6": mediaSnapshot.optional() }).optional(),
}));

export type HomeDiagnosticNode = z.infer<typeof diagnosticNodesSchema>[string];
export type IpKind = z.infer<typeof ipType>;
export type IpProviders = z.infer<typeof ipProvidersSchema>;
export type RiskScores = z.infer<typeof riskScoresSchema>;
type RiskProvider = typeof RISK_PROVIDERS[number];

export const ipKinds: Record<IpKind, string> = {
  isp: "家宽", "line-isp": "家宽", hosting: "机房", business: "企业", education: "教育", government: "政府",
  banking: "银行", organization: "机构", military: "军事", library: "图书馆", cdn: "CDN",
  "mobile-isp": "移动网络", "web-spider": "网络爬虫", reserved: "保留", other: "其他",
};
export const dbIpRisk = { "0": "低风险", "50": "中风险", "100": "高风险" } as const;

export function isYoutubeChina(service: keyof typeof MEDIA_SERVICES, row?: MediaCheck, fallback?: MediaCheck) {
  if (service !== "Youtube" || row?.status !== "blocked") return false;
  return row.region === "CN" || (!row.region && fallback?.status === "blocked" && fallback.region === "CN");
}

export function riskValue(provider: RiskProvider, scores?: RiskScores, providers?: IpProviders) {
  return scores?.[provider] ?? (provider === "Scamalytics" ? undefined : providers?.[provider]?.score);
}

export function riskPresentation(provider: RiskProvider, value?: string) {
  if (value === undefined) return { label: "暂无评分", tone: "neutral" };
  const number = Number.parseFloat(value);
  // The sources use different scales. These thresholds follow the script's
  // score bands, including ipapi's percentage display.
  const level = provider === "Scamalytics" ? number < 20 ? "low" : number < 60 ? "medium" : number < 90 ? "high" : "very-high"
    : provider === "IP2Location" ? number < 33 ? "low" : number < 66 ? "medium" : "high"
      : provider === "AbuseIPDB" ? number < 25 ? "low" : number < 75 ? "high" : "very-high"
        : number < .85 ? "very-low" : number < 3 ? "low" : "elevated";
  const labels = { "very-low": "极低风险", low: "低风险", medium: "中风险", elevated: "风险升高", high: "高风险", "very-high": "极高风险" };
  return { label: labels[level], tone: level === "high" || level === "very-high" ? "bad" : level === "medium" || level === "elevated" ? "warn" : "good" };
}
