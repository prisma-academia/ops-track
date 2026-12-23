import { describe, expect, it } from "vitest";
import { canonicalPermissions, legacyMobileKeys, permissionsForClients } from "@/lib/auth/permission-merge";
import { ALL_PERMISSIONS, splitTenantPermissions } from "@/lib/auth/permissions";

describe("D-70 one permission catalogue", () => {
  it("translates mobile grants, adds the reads they implied, and leaves web grants alone", () => {
    expect(canonicalPermissions(["mobile.tenant.dippings:write", "tenant.fleet.trucks:read"])).toEqual([
      "tenant.bank-accounts:read", "tenant.clients:read", "tenant.dippings:read", "tenant.dippings:write", "tenant.fleet.trucks:read", "tenant.prices:read", "tenant.stations:read",
    ]);
    expect(canonicalPermissions(["tenant.shifts:write"])).toEqual(["tenant.shifts:write"]);
    expect(canonicalPermissions(["mobile.tenant.gone:read"])).not.toContain("mobile.tenant.gone:read");
  });

  it("every canonical key it produces exists in the catalogue", () => {
    const known = new Set(ALL_PERMISSIONS.map((p) => p.key as string));
    const all = canonicalPermissions(["mobile.tenant.dippings:write", "mobile.tenant.reports:write", "mobile.tenant.shifts:write", "mobile.tenant.expenses:write", "mobile.tenant.tickets:write", "mobile.tenant.attendants:write", "mobile.tenant.waybills:write", "mobile.tenant.notifications:read", "mobile.tenant.station-info:update"]);
    expect(all.filter((k) => !known.has(k))).toEqual([]);
    expect(ALL_PERMISSIONS.some((p) => p.key.startsWith("mobile."))).toBe(false);
  });

  it("keeps sending the current app the old keys it checks", () => {
    expect(legacyMobileKeys(["tenant.shifts:write"])).toEqual(["mobile.tenant.shifts:read", "mobile.tenant.shifts:write"]);
    expect(permissionsForClients(["mobile.tenant.waybills:read"])).toEqual(expect.arrayContaining(["tenant.waybills:read", "mobile.tenant.waybills:read"]));
  });

  it("stores canonical keys when an old client sends mobile ones", () => {
    expect(splitTenantPermissions(["mobile.tenant.expenses:read", "tenant.fleet.drivers:read"])).toEqual({
      fleetPermissions: ["tenant.fleet.drivers:read"],
      stationPermissions: ["tenant.bank-accounts:read", "tenant.clients:read", "tenant.expenses:read", "tenant.prices:read", "tenant.stations:read"],
    });
  });
});
