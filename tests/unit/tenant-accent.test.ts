import { describe, expect, it } from "vitest";
import { accentCss, accentTokens, accessibleForeground, contrastRatio, darkenForText } from "@/lib/ui/contrast";

describe("UX-001 tenant accent", () => {
  it("measures contrast like WCAG", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 0);
    // 11 §5.1: white on the brand orange is about 3.2:1, navy on it about 5.9:1
    expect(contrastRatio("#ffffff", "#e76a2f")).toBeLessThan(4.5);
    expect(contrastRatio("#000e2d", "#e76a2f")).toBeGreaterThan(4.5);
  });

  it("picks a readable foreground for light and dark colours", () => {
    expect(accessibleForeground("#e76a2f").colour).toBe("#000e2d");
    expect(accessibleForeground("#1e3a8a").colour).toBe("#ffffff");
    for (const c of ["#e76a2f", "#1e3a8a", "#ffee00", "#777777", "#10b981"]) {
      expect(accessibleForeground(c).ratio).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("darkens a colour until text on white reaches 4.5:1", () => {
    const text = darkenForText("#ffcc00");
    expect(contrastRatio(text, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(darkenForText("#1e3a8a")).toBe("#1e3a8a");
  });

  it("applies nothing for the default, missing or invalid colours", () => {
    expect(accentTokens("#0f172a", "#0f172a")).toBeNull();
    expect(accentTokens(undefined)).toBeNull();
    expect(accentTokens("red;}body{display:none")).toBeNull();
  });

  it("writes CSS that only carries validated hex", () => {
    const t = accentTokens("#E76A2F", "#0f172a");
    expect(t).not.toBeNull();
    const css = accentCss(t!);
    expect(css).toContain("--tenant-accent:#e76a2f");
    expect(css).toMatch(/^[a-z:().#;{}\-0-9]+$/);
  });
});
