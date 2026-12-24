import { describe, expect, it } from "vitest";
import { runWithContext } from "@/lib/db/tenant-context";
import { postJournal, reverseJournal, trialBalance } from "@/lib/ledger/post";
import { makeTenant, prisma } from "./helpers";

async function setup(name: string) {
  const t = await makeTenant(name);
  const ctx = { mode: "tenant-admin" as const, tenantId: t.id };
  const accounts = await runWithContext(ctx, async () => {
    const mk = (code: string, name: string, type: "ASSET" | "LIABILITY" | "REVENUE" | "EXPENSE") => prisma.ledgerAccount.create({ data: { tenantId: t.id, code, name, type } });
    return { cash: await mk("1000", "Cash on hand", "ASSET"), bank: await mk("1100", "Bank", "ASSET"), sales: await mk("4000", "Fuel sales", "REVENUE"), cogs: await mk("5000", "Cost of fuel sold", "EXPENSE") };
  });
  return { t, ctx, accounts };
}

describe("DM-002 ledger", () => {
  it("posts balanced journals with sequential numbers, idempotently, and reverses them", async () => {
    const { t, ctx, accounts } = await setup("Ledger Fuels");
    await runWithContext(ctx, async () => {
      const sale = { tenantId: t.id, businessDate: "2026-12-20", sourceType: "StationDay", sourceId: "day-1", description: "Day sales", idempotencyKey: "station-day:day-1:sales" };
      const j1 = await postJournal({ ...sale, lines: [{ accountId: accounts.cash.id, debit: "150000.50" }, { accountId: accounts.sales.id, credit: "150000.50" }] });
      expect(j1.number).toBe(1);
      expect(j1.period).toBe("2026-12");
      expect(j1.lines.map((l) => [l.debit.toFixed(2), l.credit.toFixed(2)])).toEqual([["150000.50", "0.00"], ["0.00", "150000.50"]]);

      const again = await postJournal({ ...sale, lines: [{ accountId: accounts.cash.id, debit: 1 }, { accountId: accounts.sales.id, credit: 1 }] });
      expect(again.id).toBe(j1.id);

      const j2 = await postJournal({ tenantId: t.id, businessDate: "2026-12-21", sourceType: "Lodgement", description: "Lodged", idempotencyKey: "lodge-1", lines: [{ accountId: accounts.bank.id, debit: 100000 }, { accountId: accounts.cash.id, credit: 100000 }] });
      expect(j2.number).toBe(2);

      await expect(postJournal({ tenantId: t.id, businessDate: "2026-12-21", sourceType: "X", description: "Bad", idempotencyKey: "bad-1", lines: [{ accountId: accounts.cash.id, debit: 10 }, { accountId: accounts.sales.id, credit: 9 }] })).rejects.toMatchObject({ code: "ledger_unbalanced" });

      const tb = await trialBalance(t.id);
      expect(tb.debit).toBe(tb.credit);
      expect(tb.rows.find((r) => r.code === "1000")?.balance).toBe("50000.50");
      expect(tb.rows.find((r) => r.code === "4000")?.balance).toBe("150000.50");
      expect((await trialBalance(t.id, "2026-12-20")).rows.find((r) => r.code === "1000")?.balance).toBe("150000.50");

      const rev = await reverseJournal({ tenantId: t.id, journalId: j2.id, reason: "Wrong bank", businessDate: "2026-12-22" });
      expect(rev.number).toBe(3);
      expect(rev.reversalOfId).toBe(j2.id);
      expect(rev.lines.map((l) => [l.debit.toFixed(2), l.credit.toFixed(2)])).toEqual([["0.00", "100000.00"], ["100000.00", "0.00"]]);
      expect((await prisma.journal.findUniqueOrThrow({ where: { id: j2.id } })).status).toBe("REVERSED");
      expect((await reverseJournal({ tenantId: t.id, journalId: j2.id, reason: "Again", businessDate: "2026-12-22" })).id).toBe(rev.id);
      await expect(reverseJournal({ tenantId: t.id, journalId: rev.id, reason: "Undo the undo" })).rejects.toMatchObject({ code: "journal_is_reversal" });
      expect((await trialBalance(t.id)).rows.find((r) => r.code === "1000")?.balance).toBe("150000.50");
    });
  });

  it("refuses inactive accounts, other tenants' accounts and closed months", async () => {
    const a = await setup("Ledger A");
    const b = await setup("Ledger B");
    await runWithContext(a.ctx, async () => {
      await prisma.ledgerAccount.update({ where: { id: a.accounts.cogs.id }, data: { isActive: false } });
      const base = { tenantId: a.t.id, businessDate: "2026-11-10", sourceType: "X", description: "Test" };
      await expect(postJournal({ ...base, idempotencyKey: "i1", lines: [{ accountId: a.accounts.cogs.id, debit: 5 }, { accountId: a.accounts.cash.id, credit: 5 }] })).rejects.toMatchObject({ code: "ledger_account_inactive" });
      await expect(postJournal({ ...base, idempotencyKey: "i2", lines: [{ accountId: b.accounts.cash.id, debit: 5 }, { accountId: a.accounts.cash.id, credit: 5 }] })).rejects.toMatchObject({ code: "ledger_account_not_found" });

      await prisma.accountingPeriod.create({ data: { tenantId: a.t.id, period: "2026-11", status: "CLOSED" } });
      await expect(postJournal({ ...base, idempotencyKey: "i3", lines: [{ accountId: a.accounts.bank.id, debit: 5 }, { accountId: a.accounts.cash.id, credit: 5 }] })).rejects.toMatchObject({ code: "period_closed" });
      const ok = await postJournal({ ...base, businessDate: "2026-12-01", idempotencyKey: "i4", lines: [{ accountId: a.accounts.bank.id, debit: 5 }, { accountId: a.accounts.cash.id, credit: 5 }] });
      expect(ok.number).toBe(1);
    });
    await runWithContext(b.ctx, async () => {
      const first = await postJournal({ tenantId: b.t.id, businessDate: "2026-12-01", sourceType: "X", description: "B's first", idempotencyKey: "i4", lines: [{ accountId: b.accounts.bank.id, debit: 7 }, { accountId: b.accounts.cash.id, credit: 7 }] });
      expect(first.number).toBe(1);
    });
  });

  it("the database itself rejects unbalanced, edited, deleted and closed-period journals", async () => {
    const { t, ctx, accounts } = await setup("Ledger DB");
    await runWithContext(ctx, async () => {
      const raw = (n: number, period: string, date: string, debit: string, credit: string) =>
        prisma.journal.create({
          data: {
            tenantId: t.id, number: n, businessDate: new Date(`${date}T00:00:00Z`), period, sourceType: "Raw", description: "Raw", idempotencyKey: `raw-${n}`,
            lines: { create: [{ tenantId: t.id, lineNo: 1, accountId: accounts.cash.id, debit }, { tenantId: t.id, lineNo: 2, accountId: accounts.sales.id, credit }] },
          },
          include: { lines: true },
        });

      await expect(raw(90, "2026-12", "2026-12-05", "10", "9")).rejects.toThrow(/ledger_unbalanced/);
      await expect(raw(91, "2026-11", "2026-12-05", "10", "10")).rejects.toThrow();
      expect(await prisma.journal.count({ where: { tenantId: t.id } })).toBe(0);

      const ok = await raw(92, "2026-12", "2026-12-05", "10", "10");
      await expect(prisma.journalLine.update({ where: { id: ok.lines[0].id }, data: { debit: "11" } })).rejects.toThrow(/ledger_immutable/);
      await expect(prisma.journalLine.delete({ where: { id: ok.lines[0].id } })).rejects.toThrow(/ledger_immutable/);
      await expect(prisma.journal.update({ where: { id: ok.id }, data: { description: "Edited" } })).rejects.toThrow(/ledger_immutable/);
      await expect(prisma.journal.delete({ where: { id: ok.id } })).rejects.toThrow(/ledger_immutable/);
      await prisma.journal.update({ where: { id: ok.id }, data: { status: "REVERSED" } });

      await prisma.accountingPeriod.create({ data: { tenantId: t.id, period: "2026-10", status: "CLOSED" } });
      await expect(raw(93, "2026-10", "2026-10-05", "10", "10")).rejects.toThrow(/period_closed/);
      expect((await prisma.journalLine.findMany({ where: { journalId: ok.id } })).map((l) => l.debit.toFixed(2))).toEqual(["10.00", "0.00"]);
    });
  });
});
