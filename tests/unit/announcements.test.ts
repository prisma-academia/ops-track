import { describe, expect, it } from "vitest";
import { audienceMatches, parseAudience, type AudienceContext } from "@/lib/platform/announcements";

const ctx: AudienceContext = { tenantId: "t1", isOwner: false, modules: ["STATION"], planCode: "starter", subscriptionStatus: "TRIALING" };

describe("CON-005 announcement audience", () => {
  it("empty audience reaches everyone", () => {
    expect(audienceMatches(parseAudience({}), ctx)).toBe(true);
  });
  it("every given filter must match", () => {
    expect(audienceMatches(parseAudience({ planCodes: ["starter", "growth"] }), ctx)).toBe(true);
    expect(audienceMatches(parseAudience({ planCodes: ["growth"] }), ctx)).toBe(false);
    expect(audienceMatches(parseAudience({ subscriptionStatuses: ["TRIALING"], modules: ["FLEET"] }), ctx)).toBe(false);
    expect(audienceMatches(parseAudience({ modules: ["FLEET", "STATION"] }), ctx)).toBe(true);
    expect(audienceMatches(parseAudience({ tenantIds: ["t2"] }), ctx)).toBe(false);
    expect(audienceMatches(parseAudience({ ownersOnly: true }), ctx)).toBe(false);
    expect(audienceMatches(parseAudience({ ownersOnly: true }), { ...ctx, isOwner: true })).toBe(true);
  });
  it("tenants without a subscription don't match plan or status filters", () => {
    expect(audienceMatches(parseAudience({ planCodes: ["starter"] }), { ...ctx, planCode: null })).toBe(false);
  });
  it("a malformed audience reaches no one rather than everyone", () => {
    expect(audienceMatches(parseAudience({ planCodes: "starter" }), ctx)).toBe(false);
  });
});
