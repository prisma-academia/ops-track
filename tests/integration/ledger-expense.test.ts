import { describe, expect, it } from "vitest";
import { applyExpenseStatus } from "@/lib/finance/expense-approval";
import { trialBalance } from "@/lib/ledger/post";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

describe("DM-003 expenses → ledger", () => {
  it("an approved expense posts once, from cash or bank, on its station", async () => {
    const t = await makeTenant("Expense Fuels");
    await asPlatform(async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Jos Rd" } });
      const clerk = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, passwordHash: "x" } as never });
      const boss = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("b")}@example.com`, passwordHash: "x", isOwner: true } as never });
      const cash = await prisma.expense.create({ data: { tenantId: t.id, stationId: st.id, category: "FUEL_FOR_GEN", paymentMethod: "CASH", amount: 25000, description: "Generator diesel", recordedById: clerk.id } });
      const bank = await prisma.expense.create({ data: { tenantId: t.id, stationId: st.id, category: "MAINTENANCE", paymentMethod: "BANK_TRANSFER", amount: 60000, description: "Pump repair", recordedById: clerk.id } });
      const rejected = await prisma.expense.create({ data: { tenantId: t.id, stationId: st.id, category: "OTHER", paymentMethod: "CASH", amount: 5000, description: "Snacks", recordedById: clerk.id } });

      for (const e of [cash, bank]) await applyExpenseStatus(prisma, { expenseId: e.id, tenantId: t.id, actorUserId: boss.id, status: "APPROVED" });
      await applyExpenseStatus(prisma, { expenseId: rejected.id, tenantId: t.id, actorUserId: boss.id, status: "REJECTED" });
      // Approving again is a no-op and doesn't post twice.
      await applyExpenseStatus(prisma, { expenseId: cash.id, tenantId: t.id, actorUserId: boss.id, status: "APPROVED" });

      const bal = Object.fromEntries((await trialBalance(t.id)).rows.map((r) => [r.code, Number(r.balance)]));
      expect(bal).toMatchObject({ "6000": 85000, "1000": -25000, "1100": -60000 });
      const lines = await prisma.journalLine.findMany({ where: { tenantId: t.id, account: { code: "6000" } }, select: { stationId: true } });
      expect(lines.map((l) => l.stationId)).toEqual([st.id, st.id]);
      expect(await prisma.journal.count({ where: { tenantId: t.id, sourceType: "Expense" } })).toBe(2);
    });
  });
});
