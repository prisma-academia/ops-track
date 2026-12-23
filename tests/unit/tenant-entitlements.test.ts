import { describe, expect, it } from "vitest";
import { computeEntitlements } from "@/lib/billing/entitlements";
import { combineEntitlements, moduleInPlan } from "@/lib/tenant/entitlements";

const base = { status: "ACTIVE", activeModules: ["STATION", "FLEET"], settingsJson: {}, readOnly: false, billingEnabled: true, access: "full" as const };

describe("TEN-001 entitlements service", () => {
  it("without plan rules everything switched on is usable", () => {
    const e = combineEntitlements({ ...base, plan: null });
    expect(e.modules).toEqual(["STATION", "FLEET"]);
    expect(e.modulesNeedingUpgrade).toEqual([]);
    expect(e.limits.stations).toBeNull();
    expect(e.switches.clientPortal).toBe(true);
    expect(moduleInPlan(null, "FLEET")).toBe(true);
  });

  it("keeps only modules the plan includes and lists the rest for an upsell", () => {
    const plan = computeEntitlements({ plan: { modules: ["STATION"], stations: 2 } });
    const e = combineEntitlements({ ...base, plan });
    expect(e.modules).toEqual(["STATION"]);
    expect(e.modulesNeedingUpgrade).toEqual(["FLEET"]);
    expect(e.limits.stations).toBe(2);
    expect(moduleInPlan(plan, "FLEET")).toBe(false);
  });

  it("a plan can leave the customer portal out; the platform switch still wins", () => {
    const noPortal = computeEntitlements({ plan: { features: { clientPortal: false } } });
    expect(combineEntitlements({ ...base, plan: noPortal }).switches.clientPortal).toBe(false);
    const addon = computeEntitlements({ plan: { features: { clientPortal: false } }, addons: [{ entitlementKey: "clientPortal", quantity: 1 }] });
    expect(combineEntitlements({ ...base, plan: addon }).switches.clientPortal).toBe(true);
    expect(combineEntitlements({ ...base, settingsJson: { allowClientPortal: false }, plan: addon }).switches.clientPortal).toBe(false);
  });

  it("API access needs the platform switch", () => {
    expect(combineEntitlements({ ...base, plan: null }).switches.apiAccess).toBe(false);
    expect(combineEntitlements({ ...base, settingsJson: { allowApiAccess: true }, plan: null }).switches.apiAccess).toBe(true);
  });
});
