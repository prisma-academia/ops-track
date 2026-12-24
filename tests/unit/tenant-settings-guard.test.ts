import { describe, expect, it } from "vitest";
import { parseTenantSettings, platformManagedKeysIn } from "@/lib/tenant/settings";

describe("tenant settings: platform-managed keys", () => {
  it("flags capacity caps, feature gates, maintenance and module access", () => {
    expect(platformManagedKeysIn({ maxUsers: 500, timezone: "Africa/Lagos" })).toEqual(["maxUsers"]);
    expect(
      platformManagedKeysIn({ maxStations: 99, maxOrganizations: 9, allowApiAccess: true, allowClientPortal: true, maintenanceMode: false, maintenanceMessage: "x", enabledModules: [] }),
    ).toHaveLength(7);
  });

  it("lets ordinary tenant settings through", () => {
    expect(platformManagedKeysIn({ timezone: "Africa/Lagos", currency: "NGN", logoKey: "k", showOnLanding: true, fleet: {} })).toEqual([]);
    expect(platformManagedKeysIn(undefined)).toEqual([]);
    expect(platformManagedKeysIn(["maxUsers"])).toEqual([]);
  });

  it("never lists a workspace on the website without consent", () => {
    expect(parseTenantSettings({}).showOnLanding).toBe(false);
    expect(parseTenantSettings(null).showOnLanding).toBe(false);
  });
});
