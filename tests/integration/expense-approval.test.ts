import { describe, expect, it, vi } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";

let actor: TenantActor | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { PATCH as patchFleetExpense } from "@/app/api/tenant/fleet/expenses/[expenseId]/route";
import { applyExpenseStatus, assertExpenseDecision } from "@/lib/finance/expense-approval";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const KEY = PERMISSIONS.TENANT_EXPENSES_WRITE.key;

describe("FIN-004 expense approvals", () => {
  it("one-way transitions, separation of duties, owner above the threshold, payment posted once", async () => {
    const t = await makeTenant("Spend Wise");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const mk = (isOwner = false) => prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", isOwner, stationPermissions: [KEY] } as never });
      const [clerkU, managerU, ownerU] = await Promise.all([mk(), mk(), mk(true)]);
      const as = (u: { id: string; isOwner: boolean }): TenantActor => ({ kind: "tenant", userId: u.id, tenantId: t.id, isOwner: u.isOwner, organizationId: null, activeModules: ["STATION", "FLEET"], permissions: new Set([KEY, PERMISSIONS.TENANT_FLEET_LEDGER_WRITE.key]) });
      const [clerk, manager, owner] = [as(clerkU), as(managerU), as(ownerU)];
      const expense = (amount: number, context: "STATION" | "FLEET" = "STATION") =>
        prisma.expense.create({ data: { tenantId: t.id, context, category: "UTILITIES", paymentMethod: "CASH", amount, description: "Generator diesel", recordedById: clerk.userId } });
      const decide = async (who: TenantActor, id: string, status: "APPROVED" | "REJECTED" | "PENDING") => {
        const e = await prisma.expense.findUniqueOrThrow({ where: { id } });
        if (await assertExpenseDecision(who, e, status, KEY)) await applyExpenseStatus(prisma, { expenseId: id, tenantId: t.id, actorUserId: who.userId, status });
        return prisma.expense.findUniqueOrThrow({ where: { id } });
      };

      const small = await expense(45_000);
      await expect(decide(clerk, small.id, "APPROVED")).rejects.toMatchObject({ code: "sod_self_review" });
      expect((await decide(manager, small.id, "APPROVED")).status).toBe("APPROVED");
      expect(await prisma.transaction.count({ where: { expenseId: small.id } })).toBe(1);
      await expect(decide(manager, small.id, "REJECTED")).rejects.toMatchObject({ code: "invalid_transition" });
      await expect(decide(owner, small.id, "PENDING")).rejects.toMatchObject({ code: "invalid_transition" });
      expect((await decide(manager, small.id, "APPROVED")).status).toBe("APPROVED"); // repeat is a no-op
      expect(await prisma.transaction.count({ where: { expenseId: small.id } })).toBe(1);

      const big = await expense(250_000);
      await expect(decide(manager, big.id, "APPROVED")).rejects.toMatchObject({ code: "owner_approval_required", message: expect.stringContaining("₦100,000") });
      expect((await decide(manager, big.id, "REJECTED")).status).toBe("REJECTED");
      expect((await decide(clerk, big.id, "PENDING")).status).toBe("PENDING"); // fixed and resubmitted
      expect((await decide(owner, big.id, "APPROVED")).status).toBe("APPROVED");
      const log = await prisma.stateTransition.findMany({ where: { aggregateId: big.id }, orderBy: { createdAt: "asc" } });
      expect(log.map((l) => l.action)).toEqual(["reject", "resubmit", "approve"]);

      // The fleet route had no separation of duties before.
      const fleet = await expense(10_000, "FLEET");
      actor = clerk;
      const res = await patchFleetExpense(
        new Request("http://acme.opstrack.test/api/tenant/fleet/expenses/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "APPROVED" }) }),
        { params: Promise.resolve({ expenseId: fleet.id }) },
      );
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("sod_self_review");
    });
  });
});
