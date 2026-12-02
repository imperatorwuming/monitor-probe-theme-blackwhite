import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
const bootstrap = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
const removed = ["diagnostic", "clearsky", "slate", "slate-light", "glacier", "orbital"];

function firstPaint(appearance: string | null, fallback: string | null, dark = false) {
  const values = new Map<string, string>();
  if (appearance !== null) values.set("blackwhite:appearance", appearance);
  if (fallback !== null) values.set("blackwhite:appearance-default", fallback);
  const root = { dataset: {} as Record<string, string>, style: { colorScheme: "" } };
  const meta = { content: "" };
  runInNewContext(bootstrap, {
    localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
    window: { matchMedia: () => ({ matches: dark }) },
    document: { documentElement: root, querySelector: () => meta },
  });
  return { root, meta };
}

describe("appearance before first paint", () => {
  for (const encode of [(value: string) => value, JSON.stringify]) {
    it.each(removed)("ignores removed %s preferences and uses a valid cached default", (appearance) => {
      const { root, meta } = firstPaint(encode(appearance), JSON.stringify("cupertino-dark"));
      expect(root.dataset).toEqual({ appearance: "dark", themeStyle: "cupertino", layoutStyle: "cupertino" });
      expect(root.style.colorScheme).toBe("dark");
      expect(meta.content).toBe("#141416");
    });
    it.each(removed)("resolves the system appearance when cached %s defaults were removed", (appearance) => {
      expect(firstPaint(encode(appearance), encode(appearance), true).root.dataset).toEqual({ appearance: "dark", themeStyle: "default", layoutStyle: "default" });
    });
  }
  it.each(["aurora", JSON.stringify("aurora")])("restores Aurora cards with the Cupertino workspace before first paint (%s)", (stored) => {
    const { root, meta } = firstPaint(stored, null, true);
    expect(root.dataset).toEqual({ appearance: "light", themeStyle: "aurora", layoutStyle: "cupertino" });
    expect(root.style.colorScheme).toBe("light");
    expect(meta.content).toBe("#F5F5F7");
  });
  it.each(["cupertino-dense", JSON.stringify("cupertino-dense")])("restores the dense Cupertino layout from the cached default (%s)", (stored) => {
    const { root } = firstPaint(null, stored, true);
    expect(root.dataset).toEqual({ appearance: "light", themeStyle: "cupertino-dense", layoutStyle: "cupertino" });
    expect(root.style.colorScheme).toBe("light");
  });
  it.each([["light", "#edf3fc"], ["dark", "#0b111c"]])("applies the crystal %s palette before first paint", (scheme, color) => {
    const appearance = `crystal-${scheme}`;
    for (const [stored, cached] of [[JSON.stringify(appearance), null], [null, appearance]]) {
      const { root, meta } = firstPaint(stored, cached, scheme === "light");
      expect(root.dataset).toEqual({ appearance: scheme, themeStyle: appearance, layoutStyle: "cupertino" });
      expect(root.style.colorScheme).toBe(scheme);
      expect(meta.content).toBe(color);
    }
  });
  it.each(["light", "dark", "system", "luminous", "cupertino", "cupertino-dark"])("accepts the retained %s appearance", (appearance) => {
    const { root } = firstPaint(JSON.stringify(appearance), null);
    expect(root.dataset.themeStyle).toBe(appearance.startsWith("cupertino") ? "cupertino" : appearance === "luminous" ? "luminous" : "default");
  });
});
