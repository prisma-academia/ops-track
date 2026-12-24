import { describe, expect, it } from "vitest";
import { checkLimit, computeEntitlements, parseEntitlements } from "@/lib/billing/entitlements";
import { SEED_PLANS } from "@/lib/billing/catalogue";

describe("BIL-005 entitlements", () => {
  const growth = SEED_PLANS.find((p) => p.code === "growth")!.entitlements;
  it("plan + add-ons + overrides", () => {
    const e = computeEntitlements({
      plan: growth,
      addons: [
        { entitlementKey: "stations", quantity: 2 },
        { entitlementKey: "clientPortal", quantity: 1 },
      ],
      overrides: { users: null, features: { ai: true } },
    });
    expect(e.stations).toBe(7);
    expect(e.users).toBeNull();
    expect(e.features).toEqual({ clientPortal: true, ai: true });
  });
  it("unlimited stays unlimited when add-ons are bought", () => {
    expect(computeEntitlements({ plan: { stations: null }, addons: [{ entitlementKey: "stations", quantity: 3 }] }).stations).toBeNull();
  });
  it("malformed catalogue rows fail open (never lock a tenant out)", () => {
    expect(parseEntitlements({ stations: "lots" }).stations).toBeNull();
  });
  it("limit check", () => {
    const e = computeEntitlements({ plan: { stations: 3 } });
    expect(checkLimit(e, "stations", 2)).toEqual({ ok: true });
    expect(checkLimit(e, "stations", 3)).toEqual({ ok: false, key: "stations", limit: 3, used: 3 });
  });
  it("every seeded plan parses", () => {
    for (const p of SEED_PLANS) expect(() => parseEntitlements(p.entitlements)).not.toThrow();
  });
});
