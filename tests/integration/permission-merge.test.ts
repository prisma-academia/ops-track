import { describe, expect, it } from "vitest";
import { canonicalPermissions } from "@/lib/auth/permission-merge";
import { basePrisma } from "@/lib/db/base-client";

describe("D-70 grant migration", () => {
  it("the SQL function agrees with the code mapping", async () => {
    const cases = [
      ["mobile.tenant.dippings:write", "tenant.fleet.trucks:read"],
      ["mobile.tenant.station-info:update"],
      ["tenant.shifts:write", "tenant.expenses:read"],
      [],
    ];
    for (const keys of cases) {
      const rows = await basePrisma.$queryRawUnsafe<{ merged: string[] }[]>(`SELECT opstrack_merge_mobile_permissions($1::text[]) AS merged`, keys);
      expect(rows[0].merged, JSON.stringify(keys)).toEqual(canonicalPermissions(keys));
    }
  });
});
