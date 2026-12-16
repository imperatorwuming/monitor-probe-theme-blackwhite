import { regionLabel } from "@/utils/regionLabel";
import { MEDIA_SERVICES, type MediaCheck, type MediaName, type MediaRow } from "./homeDiagnostics";

export const mediaDescriptions: Partial<Record<MediaName, string>> = {
  Claude: "Claude 网页入口。地区来自 claude.ai，需验证时无法确认登录或对话权限",
  Gemini: "Gemini 网页功能标记与服务地区",
  Meta: "mihomoQ/IPQuality 的 Meta 社交服务检测，依据 Facebook、Meta 官网和 WhatsApp",
  MetaAI: "Meta AI 网页应用与地区限制标记",
  Spotify: "Spotify 注册服务的市场开放状态，不代表全部曲库权限",
  InstagramAudio: "Instagram 公开样本的音乐静音状态，版权可能因曲目而异",
};

const mediaRules = {
  network: "网络请求失败", timeout: "请求超时", oversize: "页面过大", "dns-error": "域名解析失败", family: "地址族不匹配",
  "rate-limit": "服务端限流", "server-error": "服务端返回错误", "http-451": "法律限制", "cf-header": "Cloudflare 验证响应头",
  "unexpected-http": "未识别的 HTTP 响应", "challenge-title": "浏览器验证页", forbidden: "请求被拒，原因不明",
  "no-signal": "没有可靠的页面标记", "geo-redirect": "跳转至地区限制页", "geo-page": "页面明确限制地区",
  "claude-login": "已识别 Claude 登录页", "meta-app": "已识别 Meta AI 应用", "meta-challenge": "Meta AI 要求浏览器验证",
  "gemini-on": "Gemini 网页功能已开启", "gemini-off": "Gemini 网页功能已关闭", "gemini-conflict": "网页功能标记冲突",
  "gemini-app": "仅识别到 Gemini 应用", "page-region": "仅识别到网页地区",
} as const satisfies Record<NonNullable<MediaCheck["rule"]>, string>;
const regionSources = { "claude-trace": "Claude 同地址族入口", page: "服务页面", "region-restriction": "RegionRestrictionCheck" };
const policies = { supported: "官方支持该地区", unlisted: "未列入官方支持地区", workspace: "仅限 Workspace", subregion: "部分地区例外" };
const apiSignals = { failed: "请求失败", unconfirmed: "未获得明确的认证响应", "auth-required": "服务要求身份认证" };
const browserSignals = {
  restricted: "页面明确限制地区", "rate-limited": "页面提示限流", challenge: "仍需人工验证",
  composer: "已显示对话输入框", login: "已显示登录入口", unknown: "未识别到明确页面",
  error: "启动或加载失败，请检查浏览器及沙箱环境", timeout: "检测超时",
  "low-memory": "可用内存不足，已跳过", missing: "未找到 Chromium 或 Chrome",
  "no-family": "未解析到同地址族的公网地址，已跳过",
} satisfies Record<NonNullable<MediaCheck["browser"]>, string>;

export const mediaStatuses = { unlocked: "解锁", blocked: "屏蔽", partial: "部分解锁", unsupported: "不支持",
  "api-reachable": "接口可达",
  region: "仅地区", reachable: "可访问", challenge: "需验证", denied: "请求被拒", "region-supported": "地区支持",
  restricted: "地区受限", conditional: "有条件", "rate-limited": "请求限流", unavailable: "服务异常", failed: "检测失败", unknown: "未知",
} as const satisfies Record<MediaCheck["status"], string>;

export function mediaCheckDetails(check: MediaCheck, region = check.region) {
  return [
    check.httpStatus && `HTTP ${check.httpStatus}`,
    check.rule && mediaRules[check.rule],
    check.api && `匿名接口${check.apiHttpStatus ? " HTTP " + check.apiHttpStatus : ""} · ${apiSignals[check.api]}`,
    check.browser && `浏览器 · ${browserSignals[check.browser]}`,
    region && check.regionSource && `${regionSources[check.regionSource]}识别为 ${region}（${regionLabel(region)}）`,
    check.policy && `${policies[check.policy]}${check.policyDate ? `（名单更新于 ${check.policyDate}）` : ""}`,
  ].filter(Boolean).join(" · ");
}

export function mediaTooltip(name: MediaName, row?: MediaRow) {
  if (!row?.check?.rule) return mediaDescriptions[name];
  return [`${MEDIA_SERVICES[name]} · ${mediaStatuses[row.status]}`, `网页检测 · ${mediaStatuses[row.check.status]}`,
    mediaCheckDetails(row.check, row.region), "未验证账号登录或实际对话权限"].join("\n");
}
