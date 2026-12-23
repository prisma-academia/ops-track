import { describe, expect, it } from "vitest";
import { tasksFor } from "@/lib/tasks/inbox";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const NOW = new Date("2026-12-22T09:00:00Z");

describe("UX-004 task inbox", () => {
  it("lists what's waiting on each person, by what they may act on", async () => {
    const t = await makeTenant("Today Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Kaduna Rd" } });
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      const clerk = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, passwordHash: "x" } as never });
      // An exception the clerk owns, past due; one nobody owns.
      await prisma.ticket.create({ data: { tenantId: t.id, stationId: st.id, raisedById: owner.id, ownerId: clerk.id, category: "CASH_DISCREPANCY", severity: "HIGH", title: "Short ₦12,000", description: "x", dueAt: new Date(NOW.getTime() - 3_600_000) } });
      await prisma.ticket.create({ data: { tenantId: t.id, stationId: st.id, raisedById: owner.id, category: "CASH_DISCREPANCY", severity: "HIGH", title: "Short ₦4,000", description: "x" } });
      await prisma.stationDay.create({ data: { tenantId: t.id, stationId: st.id, businessDate: new Date("2026-12-20T00:00:00Z"), status: "SUBMITTED", submittedAt: new Date("2026-12-20T20:00:00Z") } });
      await prisma.priceChange.create({ data: { tenantId: t.id, stationId: st.id, productType: "PMS", pricePerLiter: 950, effectiveFrom: NOW, proposedById: clerk.id } });
      await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("k")}@example.com`, accountStage: "UNDER_REVIEW" } });

      const ownerTasks = await tasksFor({ kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set() } as never, { orgId: null, modules: ["STATION"] }, NOW);
      expect(ownerTasks.map((x) => x.key).sort()).toEqual(["clients-review", "days-review", "exceptions-unowned", "prices-approve"]);
      // A day submitted more than a day ago is urgent and sorts first.
      expect(ownerTasks[0]).toMatchObject({ key: "days-review", tone: "critical", count: 1 });

      const clerkTasks = await tasksFor({ kind: "tenant", tenantId: t.id, userId: clerk.id, isOwner: false, permissions: new Set([PERMISSIONS.TENANT_TICKETS_READ.key, PERMISSIONS.TENANT_PRICES_WRITE.key]) } as never, { orgId: null, modules: ["STATION"] }, NOW);
      // Their own exception (late), and no price change: they proposed it themselves.
      expect(clerkTasks).toEqual([expect.objectContaining({ key: "exceptions-mine", tone: "critical", count: 1, detail: "1 past due" })]);

      // Without the station module, nothing station-side shows.
      expect(await tasksFor({ kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set() } as never, { orgId: null, modules: ["FLEET"] }, NOW)).toEqual([]);
    });
  });
});
