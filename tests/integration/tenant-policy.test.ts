import { describe, expect, it } from "vitest";
import { getTenantPolicy, saveTenantPolicy, DEFAULT_POLICY } from "@/lib/tenant/policy";
import { assertDispatchable } from "@/lib/fleet/compliance";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

describe("TEN-003 dated tenant policies", () => {
  it("versions are append-only, dated, and drive the dispatch block", async () => {
    const t = await makeTenant("Policy Petroleum");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      expect((await getTenantPolicy(t.id)).version).toBe(0);
      const v1 = await saveTenantPolicy({ tenantId: t.id, policy: DEFAULT_POLICY, createdById: null, effectiveFrom: new Date("2026-01-01T00:00:00Z") });
      const v2 = await saveTenantPolicy({
        tenantId: t.id,
        policy: { ...DEFAULT_POLICY, documents: { blockDispatchOnExpired: false } },
        createdById: null,
        effectiveFrom: new Date("2026-06-01T00:00:00Z"),
      });
      expect([v1.version, v2.version]).toEqual([1, 2]);
      expect((await getTenantPolicy(t.id, new Date("2026-03-01T00:00:00Z"))).documents.blockDispatchOnExpired).toBe(true);
      expect((await getTenantPolicy(t.id)).documents.blockDispatchOnExpired).toBe(false);

      // With the block off, an expired road-worthiness no longer stops dispatch.
      const transporter = await prisma.transporter.create({ data: { tenantId: t.id, name: "Own" } });
      const truck = await prisma.truck.create({ data: { tenantId: t.id, transporterId: transporter.id, name: uniq("T-"), capacityLiters: 33000 } });
      await prisma.complianceDocument.create({ data: { tenantId: t.id, truckId: truck.id, type: "TRUCK_ROADWORTHINESS", expiresAt: new Date("2020-01-01T00:00:00Z") } });
      await assertDispatchable(prisma, t.id, [{ truckId: truck.id }]);
      await saveTenantPolicy({ tenantId: t.id, policy: DEFAULT_POLICY, createdById: null });
      await expect(assertDispatchable(prisma, t.id, [{ truckId: truck.id }])).rejects.toMatchObject({ code: "document_expired" });
    });
  });
});
