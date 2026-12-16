import { describe, expect, it } from "vitest";
import { diagnosticNodesSchema, mediaEvidenceSchema, mediaServicesSchema } from "../homeDiagnostics";
import { mediaCheckDetails, mediaStatuses, mediaTooltip } from "@/services/mediaPresentation";

describe("AI availability evidence", () => {
  it("separates the web challenge, anonymous API and browser observation", () => {
    const check = { status: "challenge", rule: "meta-challenge", httpStatus: 403, api: "auth-required",
      apiHttpStatus: 401, browser: "missing" };
    const row = mediaServicesSchema.parse({ MetaAI: { status: "api-reachable", check } }).MetaAI;
    const tooltip = mediaTooltip("MetaAI", row);
    for (const part of ["接口可达", "需验证", "HTTP 403", "匿名接口 HTTP 401", "未找到 Chromium"]) {
      expect(tooltip).toContain(part);
    }
    expect(tooltip).not.toContain("解锁");
    expect(mediaEvidenceSchema.safeParse({ MetaAI: { service: { ...check, browser: "HTML" } } }).success).toBe(false);
  });

  it("keeps a challenge visible alongside the regional verdict on the right family", () => {
    const check = { status: "challenge", httpStatus: 403, rule: "cf-header", regionSource: "claude-trace",
      policy: "supported", policyDate: "2026-12-13" };
    const node = diagnosticNodesSchema.parse({ sample: { "media-unlock": {
      "4": { at: "2026-12-13T12:00:00Z", state: "partial", services: { Claude: { status: "region-supported", region: "US", check } } },
      "6": { at: "2026-12-13T12:00:00Z", state: "partial", services: { Claude: { status: "challenge" } } },
    } } }).sample["media-unlock"];
    const tooltip = mediaTooltip("Claude", node?.["4"]?.services.Claude);
    for (const part of ["地区支持", "需验证", "HTTP 403", "美国", "官方支持", "2026-12-13", "未验证账号"]) {
      expect(tooltip).toContain(part);
    }
    expect(tooltip).not.toContain("解锁");
    expect(mediaTooltip("Claude", node?.["6"]?.services.Claude)).not.toContain("美国");
  });

  it("accepts prior direct results and distinguishes the new conditions from access", () => {
    const result = mediaServicesSchema.parse({
      Claude: { status: "challenge", region: "US" }, MetaAI: { status: "unlocked", mode: "native" },
      Gemini: { status: "conditional", region: "CN" },
    });
    expect(result.MetaAI?.status).toBe("unlocked");
    expect(result.Claude?.check).toBeUndefined();
    const evidence = mediaEvidenceSchema.parse({
      Gemini: { service: { status: "unlocked", region: "CN", rule: "gemini-on", policy: "workspace", regionSource: "page" } },
      MetaAI: { service: { status: "rate-limited", httpStatus: 429, rule: "rate-limit" } },
    });
    expect(mediaCheckDetails(evidence.Gemini!.service!)).toContain("仅限 Workspace");
    expect(mediaCheckDetails(evidence.MetaAI!.service!)).toContain("HTTP 429");
    for (const status of Object.keys(mediaStatuses)) {
      expect(mediaServicesSchema.safeParse({ Claude: { status } }).success).toBe(true);
    }
  });
});
