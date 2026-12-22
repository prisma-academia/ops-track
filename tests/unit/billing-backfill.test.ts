import { describe, expect, it } from "vitest";
import { planBackfill } from "@/lib/billing/backfill";

const now = new Date("2027-01-10T00:00:00Z");
const d = (s: string) => new Date(s);

describe("BIL-003 legacy → billing subscription backfill", () => {
  it("active manual deal → ACTIVE on the legacy plan with the deal's period", () => {
    const p = planBackfill({ tenantStatus: "ACTIVE", trialEndsAt: d("2026-01-01"), legacy: [{ id: "s1", status: "ACTIVE", startDate: d("2026-06-01"), endDate: d("2027-06-01") }] }, now);
    expect(p).toMatchObject({ planCode: "legacy", status: "ACTIVE", legacySubscriptionId: "s1", rule: "active_legacy_deal" });
  });
  it("expired deal → PAST_DUE with grace starting now (no retroactive cut-off)", () => {
    const p = planBackfill({ tenantStatus: "SUSPENDED", trialEndsAt: null, legacy: [{ id: "s1", status: "EXPIRED", startDate: d("2025-01-01"), endDate: d("2026-01-01") }] }, now);
    expect(p.status).toBe("PAST_DUE");
    expect(p.graceEndsAt?.toISOString()).toBe("2027-01-17T00:00:00.000Z");
  });
  it("revoked deals are ignored", () => {
    const p = planBackfill({ tenantStatus: "ACTIVE", trialEndsAt: d("2027-02-01"), legacy: [{ id: "s1", status: "REVOKED", startDate: d("2026-01-01"), endDate: d("2028-01-01") }] }, now);
    expect(p).toMatchObject({ planCode: "trial", status: "TRIALING" });
  });
  it("trial over → TRIAL_EXPIRED with the 30-day window starting now", () => {
    const p = planBackfill({ tenantStatus: "SUSPENDED", trialEndsAt: d("2026-03-01"), legacy: [] }, now);
    expect(p).toMatchObject({ status: "TRIAL_EXPIRED", trialEndsAt: now });
  });
  it("no records → grandfathered ACTIVE; archived → CANCELLED", () => {
    expect(planBackfill({ tenantStatus: "ACTIVE", trialEndsAt: null, legacy: [] }, now).rule).toBe("grandfathered_no_records");
    expect(planBackfill({ tenantStatus: "ARCHIVED", trialEndsAt: null, legacy: [] }, now).status).toBe("CANCELLED");
  });
});
