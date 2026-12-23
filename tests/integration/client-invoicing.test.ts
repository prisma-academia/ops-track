import { describe, expect, it } from "vitest";
import { actOnInvoice, draftCycleInvoices, dueCycle, markOverdueInvoices } from "@/lib/commercial/invoicing";
import { planWalletEffect } from "@/lib/commercial/client-payments";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const DAY = 86_400_000;
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as { code: string }).code);

async function setup() {
  const t = await makeTenant("Invoicing Fuels");
  return asPlatform(async () => {
    const manager = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("m")}@example.com`, passwordHash: "x", firstName: "Ada", activeModules: ["STATION"] } });
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Main Road" } });
    const start = new Date("2026-11-01T00:00:00Z");
    const client = await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, companyName: "Kano Haulage Ltd", billingModel: "POSTPAID", billingCycleDays: 30, createdAt: start } });
    const vehicle = await prisma.clientVehicle.create({ data: { tenantId: t.id, clientId: client.id, plateNumber: uniq("KAN-"), fuelType: "AGO", tankCapacity: 400 } });
    const driver = await prisma.clientDriver.create({ data: { tenantId: t.id, clientId: client.id, fullName: "Musa Bello", phone: "08000000000" } });
    const dispense = (at: Date, liters: number) =>
      prisma.clientFuelOrder.create({ data: { tenantId: t.id, stationId: st.id, clientId: client.id, vehicleId: vehicle.id, driverId: driver.id, managerId: manager.id, productType: "AGO", liters, pricePerLiter: 1200, totalAmount: liters * 1200, status: "DISPENSED", createdAt: at } });
    return { t, manager, client, dispense, start };
  });
}

describe("FIN-001 client invoicing", () => {
  it("cycle boundaries catch up over empty cycles", () => {
    const s = new Date("2026-01-01T00:00:00Z");
    expect(dueCycle(s, 30, new Date(s.getTime() + 29 * DAY))).toBeNull();
    expect(dueCycle(s, 30, new Date(s.getTime() + 75 * DAY))?.periodEnd.toISOString()).toBe(new Date(s.getTime() + 60 * DAY).toISOString());
  });

  it("drafts once per cycle, numbers on issue, goes overdue, and is payable", async () => {
    const { t, manager, client, dispense, start } = await setup();
    await asPlatform(async () => {
      await dispense(new Date(start.getTime() + 2 * DAY), 300);
      await dispense(new Date(start.getTime() + 20 * DAY), 100);
      await dispense(new Date(start.getTime() + 35 * DAY), 50); // next cycle
      const now = new Date(start.getTime() + 31 * DAY);

      expect((await draftCycleInvoices(now, { tenantId: t.id })).drafted).toBe(1);
      expect((await draftCycleInvoices(now, { tenantId: t.id })).drafted).toBe(0); // idempotent
      const draft = await prisma.clientInvoice.findFirstOrThrow({ where: { tenantId: t.id, clientId: client.id }, include: { lines: true } });
      expect({ status: draft.status, lines: draft.lines.length, total: Number(draft.totalAmount) }).toEqual({ status: "DRAFT", lines: 2, total: 480000 });
      expect(draft.invoiceNumber.startsWith("DRAFT-")).toBe(true);
      // Drafts can't be paid.
      expect(planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 480000, depositBalance: 0, outstandingDebt: 480000, invoice: { status: "DRAFT", totalAmount: 480000 } }).markInvoicePaid).toBe(false);

      const issued = await actOnInvoice({ tenantId: t.id, invoiceId: draft.id, action: "issue", actorId: manager.id, now });
      expect(issued).toMatchObject({ status: "ISSUED", invoiceNumber: "INV-000001" });
      expect(issued.dueAt!.getTime() - now.getTime()).toBe(14 * DAY);
      expect(await code(actOnInvoice({ tenantId: t.id, invoiceId: draft.id, action: "issue", actorId: manager.id }))).toBe("invalid_transition");

      await markOverdueInvoices(new Date(now.getTime() + 15 * DAY));
      expect((await prisma.clientInvoice.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("OVERDUE");
      expect(planWalletEffect({ purpose: "INVOICE_PAYMENT", amount: 480000, depositBalance: 0, outstandingDebt: 480000, invoice: { status: "OVERDUE", totalAmount: 480000 } }).markInvoicePaid).toBe(true);

      // The next cycle picks up only the later dispense.
      expect((await draftCycleInvoices(new Date(start.getTime() + 61 * DAY), { tenantId: t.id })).drafted).toBe(1);
      const second = await prisma.clientInvoice.findFirstOrThrow({ where: { tenantId: t.id, status: "DRAFT" }, include: { lines: true } });
      expect(second.lines.map((l) => Number(l.liters))).toEqual([50]);
    });
  });

  it("cancelling a draft frees its dispenses for the next run", async () => {
    const { t, manager, dispense, start } = await setup();
    await asPlatform(async () => {
      await dispense(new Date(start.getTime() + 2 * DAY), 10);
      const now = new Date(start.getTime() + 31 * DAY);
      await draftCycleInvoices(now, { tenantId: t.id });
      const d = await prisma.clientInvoice.findFirstOrThrow({ where: { tenantId: t.id } });
      expect(await code(actOnInvoice({ tenantId: t.id, invoiceId: d.id, action: "cancel", actorId: manager.id }))).toBe("remark_required");
      await actOnInvoice({ tenantId: t.id, invoiceId: d.id, action: "cancel", actorId: manager.id, reason: "Wrong price" });
      expect((await draftCycleInvoices(now, { tenantId: t.id })).drafted).toBe(1);
    });
  });
});
