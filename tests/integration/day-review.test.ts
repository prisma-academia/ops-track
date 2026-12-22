import { describe, expect, it } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { actOnDay, openDay } from "@/lib/station/day";
import { addTender } from "@/lib/station/tenders";
import { bulkReviewDayPayments, listDayPayments } from "@/lib/station/day-payments";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const DAY = "2026-12-18";

describe("STN-006 day review: bulk payment verification", () => {
  it("verifies many payments at once with separation of duties, rolls the sale up and moves stock", async () => {
    const t = await makeTenant("Review Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Bompai" } });
      await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33000, currentLiters: 20000 } as never });
      const bank = await prisma.bankAccount.create({ data: { tenantId: t.id, scope: "STATION", accountName: "Review Fuels", accountNumber: "0123456789", bankName: "Example Bank" } });
      const mk = (perms: string[]) => prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", stationPermissions: perms } as never });
      const operatorU = await mk([PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, PERMISSIONS.TENANT_SHIFTS_WRITE.key]);
      const reviewerU = await mk([PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, PERMISSIONS.TENANT_SHIFTS_WRITE.key]);
      const as = (u: { id: string; stationPermissions: string[] }): TenantActor => ({ kind: "tenant", userId: u.id, tenantId: t.id, isOwner: false, organizationId: null, activeModules: ["STATION"], permissions: new Set(u.stationPermissions) });
      const operator = as(operatorU);
      const reviewer = as(reviewerU);

      const sale = await prisma.salesLog.create({
        data: {
          tenantId: t.id, stationId: station.id, recordedById: operator.userId, productType: "PMS", litersSold: 1000, pricePerLiter: 950,
          amountPos: 600_000, amountTransfer: 350_000, logDate: new Date(`${DAY}T00:00:00Z`),
          payments: { create: [
            { tenantId: t.id, method: "POS", amount: 600_000, bankAccountId: bank.id },
            { tenantId: t.id, method: "TRANSFER", amount: 350_000, bankAccountId: bank.id },
          ] },
        },
        include: { payments: true },
      });
      const day = await openDay(operator, station.id, DAY);
      await actOnDay(operator, day.id, "start_close");
      await addTender(operator, station.id, day.id, { method: "POS", amount: 600_000 });
      await addTender(operator, station.id, day.id, { method: "TRANSFER", amount: 350_000 });
      await actOnDay(operator, day.id, "submit");

      const listed = await listDayPayments(reviewer, station.id, day.id);
      expect(listed.map((p) => p.status)).toEqual(["PENDING", "PENDING"]);
      const ids = sale.payments.map((p) => p.id);

      // The person who recorded the sale can't verify its payments.
      const self = await bulkReviewDayPayments(operator, station.id, day.id, { paymentIds: ids, status: "APPROVED" });
      expect(self.every((r) => !r.ok && /recorded yourself/.test(r.error ?? ""))).toBe(true);
      await expect(bulkReviewDayPayments(reviewer, station.id, day.id, { paymentIds: ids, status: "REJECTED" })).rejects.toMatchObject({ code: "reason_required" });

      const done = await bulkReviewDayPayments(reviewer, station.id, day.id, { paymentIds: [...ids, "not-a-payment"], status: "APPROVED" });
      expect(done.filter((r) => r.ok)).toHaveLength(2);
      expect(done.find((r) => r.paymentId === "not-a-payment")).toMatchObject({ ok: false });
      expect((await prisma.salesLog.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe("APPROVED");
      expect(await prisma.salesPaymentReview.count({ where: { paymentId: { in: ids } } })).toBe(2);
      expect(await prisma.stockMovement.count({ where: { referenceId: sale.id } })).toBe(1);
      const again = await bulkReviewDayPayments(reviewer, station.id, day.id, { paymentIds: ids, status: "APPROVED" });
      expect(again.every((r) => r.error === "Already reviewed.")).toBe(true);

      // Now the day can be approved, after which payments are frozen.
      await actOnDay(reviewer, day.id, "approve");
      await expect(bulkReviewDayPayments(reviewer, station.id, day.id, { paymentIds: ids, status: "APPROVED" })).rejects.toMatchObject({ code: "day_frozen" });
    });
  });
});
