import { describe, expect, it } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { openDay, actOnDay } from "@/lib/station/day";
import { addTender } from "@/lib/station/tenders";
import { cashPosition, decideCash, flagOverdueLodgements, recordCash } from "@/lib/station/cash";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

describe("STN-008 cash custody", () => {
  it("tracks cash from tenders through the safe to the bank, with one slip per lodgement and someone else confirming", async () => {
    const t = await makeTenant("Cash Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Gwarzo Road" } });
      const bank = await prisma.bankAccount.create({ data: { tenantId: t.id, scope: "STATION", accountName: "Cash Fuels", accountNumber: "0011223344", bankName: "Example Bank" } });
      const mk = (perms: string[]) => prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", stationPermissions: perms } as never });
      const cashierU = await mk([PERMISSIONS.TENANT_STATION_DAY_OPERATE.key]);
      const accountantU = await mk([PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key]);
      const as = (u: { id: string; stationPermissions: string[] }): TenantActor => ({ kind: "tenant", userId: u.id, tenantId: t.id, isOwner: false, organizationId: null, activeModules: ["STATION"], permissions: new Set(u.stationPermissions) });
      const [cashier, accountant] = [as(cashierU), as(accountantU)];

      const day = await openDay(cashier, station.id, "2026-12-19");
      await actOnDay(cashier, day.id, "start_close");
      await addTender(cashier, station.id, day.id, { method: "CASH", amount: 500_000 });
      await addTender(cashier, station.id, day.id, { method: "POS", amount: 200_000 });
      await prisma.expense.create({ data: { tenantId: t.id, stationId: station.id, context: "STATION", category: "FUEL_FOR_GEN", paymentMethod: "CASH", amount: 20_000, description: "Generator diesel", status: "APPROVED", recordedById: cashier.userId } });

      expect(await cashPosition(t.id, station.id)).toMatchObject({ collected: 500_000, cashExpenses: 20_000, inHand: 480_000, inSafe: 0, inTills: 480_000 });

      await expect(recordCash(cashier, station.id, { type: "SAFE_DROP", amount: 600_000 })).rejects.toMatchObject({ code: "insufficient_cash" });
      await recordCash(cashier, station.id, { type: "SAFE_DROP", amount: 450_000 });
      expect(await cashPosition(t.id, station.id)).toMatchObject({ inSafe: 450_000, inTills: 30_000 });

      await expect(recordCash(cashier, station.id, { type: "LODGEMENT", amount: 400_000, bankAccountId: bank.id })).rejects.toMatchObject({ code: "validation_error" });
      const lodge = await recordCash(cashier, station.id, { type: "LODGEMENT", amount: 400_000, bankAccountId: bank.id, reference: "TLR-7781", occurredAt: new Date("2026-12-19T15:00:00Z") });
      await expect(recordCash(cashier, station.id, { type: "LODGEMENT", amount: 50_000, bankAccountId: bank.id, reference: "TLR-7781" })).rejects.toMatchObject({ code: "duplicate_slip" });
      expect(await cashPosition(t.id, station.id)).toMatchObject({ inHand: 80_000, inSafe: 50_000, lodged: 400_000, awaitingBank: { amount: 400_000, count: 1 } });

      // Confirming: bank rights, never the recorder.
      await expect(decideCash(cashier, lodge.id, "confirm")).rejects.toMatchObject({ code: "forbidden" });
      // Overdue after the policy's 3 days → one exception.
      expect((await flagOverdueLodgements(new Date("2026-12-23T09:00:00Z"))).flagged).toBe(1);
      expect((await flagOverdueLodgements(new Date("2026-12-24T09:00:00Z"))).flagged).toBe(0);
      await expect(decideCash(accountant, lodge.id, "dispute", "")).rejects.toMatchObject({ code: "reason_required" });
      expect((await decideCash(accountant, lodge.id, "dispute", "Bank shows ₦390,000")).status).toBe("DISPUTED");
      expect((await decideCash(accountant, lodge.id, "confirm", "Bank corrected the credit")).status).toBe("CONFIRMED");
      await expect(decideCash(cashier, lodge.id, "void", "wrong")).rejects.toMatchObject({ code: "invalid_transition" });

      // The accountant's own lodgement needs someone else.
      const own = await recordCash(accountant, station.id, { type: "LODGEMENT", amount: 30_000, bankAccountId: bank.id, reference: "TLR-7790" });
      await expect(decideCash(accountant, own.id, "confirm")).rejects.toMatchObject({ code: "sod_self_review" });
      // A wrong entry is voided by its recorder, with a reason, and drops out of the balance.
      expect((await decideCash(accountant, own.id, "void", "Typed the wrong amount")).status).toBe("VOIDED");
      expect((await cashPosition(t.id, station.id)).inHand).toBe(80_000);
    });
  });
});
