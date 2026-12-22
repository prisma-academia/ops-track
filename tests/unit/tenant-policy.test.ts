import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, resolvePolicy, withinTransitTolerance } from "@/lib/tenant/policy";

describe("TEN-003 tenant policy", () => {
  it("fills gaps from defaults and drops invalid fields", () => {
    expect(resolvePolicy(null)).toEqual(DEFAULT_POLICY);
    const p = resolvePolicy({ tolerances: { transitLossPct: { PMS: 0.5 } }, timezone: "Mars/Olympus", extra: 1 });
    expect(p.tolerances.transitLossPct).toEqual({ ...DEFAULT_POLICY.tolerances.transitLossPct, PMS: 0.5 });
    expect(p.timezone).toBe("Africa/Lagos");
    expect(p).not.toHaveProperty("extra");
  });

  it("judges a shortage against the product's transit tolerance", () => {
    // 33,000 L of PMS at 0.3% allows 99 L.
    expect(withinTransitTolerance(DEFAULT_POLICY, "PMS", 33000, 99)).toEqual({ allowedLitres: 99, within: true });
    expect(withinTransitTolerance(DEFAULT_POLICY, "PMS", 33000, 100).within).toBe(false);
    expect(withinTransitTolerance(DEFAULT_POLICY, null, 33000, 5).within).toBe(false);
  });
});
