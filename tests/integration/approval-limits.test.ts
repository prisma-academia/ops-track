import { describe, expect, it } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { assertExpenseDecision } from "@/lib/finance/expense-approval";
import { DEFAULT_POLICY, saveTenantPolicy } from "@/lib/tenant/policy";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const KEY = PERMISSIONS.TENANT_EXPENSES_WRITE.key;

describe("ID-002 approval limits", () => {
  it("holds approvers to their own limit and can stop the owner approving their own entries", async () => {
    const t = await makeTenant("Limits Ltd");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const mk = (approvalLimit: number | null, isOwner = false) =>
        prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", isOwner, approvalLimit, stationPermissions: [KEY] } as never });
      const [clerkU, supervisorU, ownerU] = await Promise.all([mk(null), mk(50_000), mk(null, true)]);
      const as = (u: { id: string; isOwner: boolean }): TenantActor => ({ kind: "tenant", userId: u.id, tenantId: t.id, isOwner: u.isOwner, organizationId: null, activeModules: ["STATION"], permissions: new Set([KEY]) });
      const [supervisor, owner] = [as(supervisorU), as(ownerU)];
      const expense = (amount: number, recordedById = clerkU.id) =>
        prisma.expense.create({ data: { tenantId: t.id, context: "STATION", category: "UTILITIES", paymentMethod: "CASH", amount, description: "Diesel", recordedById } });

      // Owner threshold is ₦100,000 by default; the supervisor's own limit is ₦50,000.
      await expect(assertExpenseDecision(supervisor, await expense(60_000), "APPROVED", KEY)).rejects.toMatchObject({ code: "approval_limit_exceeded" });
      await expect(assertExpenseDecision(supervisor, await expense(50_000), "APPROVED", KEY)).resolves.toBe(true);
      await expect(assertExpenseDecision(supervisor, await expense(150_000), "APPROVED", KEY)).rejects.toMatchObject({ code: "owner_approval_required" });
      // Rejecting isn't limited by amount.
      await expect(assertExpenseDecision(supervisor, await expense(60_000), "REJECTED", KEY)).resolves.toBe(true);

      const ownExpense = await expense(10_000, owner.userId);
      await expect(assertExpenseDecision(owner, ownExpense, "APPROVED", KEY)).resolves.toBe(true);
      await saveTenantPolicy({ tenantId: t.id, policy: { ...DEFAULT_POLICY, approvals: { ...DEFAULT_POLICY.approvals, ownerMaySelfApprove: false } }, createdById: owner.userId, effectiveFrom: new Date(Date.now() - 1000) });
      await expect(assertExpenseDecision(owner, ownExpense, "APPROVED", KEY)).rejects.toMatchObject({ code: "sod_self_review" });
    });
  });
});
