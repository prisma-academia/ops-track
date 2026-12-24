import { describe, expect, it, vi } from "vitest";

const sent: Array<{ to: string; subject: string }> = [];
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string }) => { sent.push(m); }) }));

import { runCollections, setCreditHold } from "@/lib/commercial/collections";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const DAY = 86_400_000;
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as { code: string }).code);

async function setup() {
  const t = await makeTenant("Collections Fuels");
  return asPlatform(async () => {
    const client = await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, companyName: "Bauchi Movers", billingModel: "POSTPAID" } });
    const due = new Date("2026-12-01T00:00:00Z");
    const inv = await prisma.clientInvoice.create({ data: { tenantId: t.id, clientId: client.id, invoiceNumber: "INV-000001", periodStart: new Date(0), periodEnd: new Date(0), subtotal: 90000, totalAmount: 90000, status: "OVERDUE", issuedAt: new Date(due.getTime() - 14 * DAY), dueAt: due } });
    return { t, client, inv, due };
  });
}

describe("FIN-003 credit hold and dunning", () => {
  it("sends each reminder once, holds after 7 days, and lifts the hold once paid", async () => {
    const { t, client, inv, due } = await setup();
    await asPlatform(async () => {
      sent.length = 0;
      expect(await runCollections(new Date(due.getTime() + 2 * DAY), { tenantId: t.id })).toEqual({ reminders: 1, held: 0, released: 0 });
      expect(await runCollections(new Date(due.getTime() + 3 * DAY), { tenantId: t.id })).toMatchObject({ reminders: 0 });
      expect(await runCollections(new Date(due.getTime() + 8 * DAY), { tenantId: t.id })).toEqual({ reminders: 1, held: 1, released: 0 });
      expect(sent.map((m) => m.subject)).toEqual([expect.stringContaining("2 days overdue"), expect.stringContaining("8 days overdue")]);
      expect((await prisma.client.findUniqueOrThrow({ where: { id: client.id } })).creditHoldSource).toBe("AUTO");

      await prisma.clientInvoice.update({ where: { id: inv.id }, data: { status: "PAID", amountPaid: 90000 } });
      expect(await runCollections(new Date(due.getTime() + 9 * DAY), { tenantId: t.id })).toMatchObject({ released: 1 });
      expect((await prisma.client.findUniqueOrThrow({ where: { id: client.id } })).creditHoldAt).toBeNull();
    });
  });

  it("a manual hold needs a reason and is not lifted by the job", async () => {
    const { t, client, inv, due } = await setup();
    await asPlatform(async () => {
      await prisma.clientInvoice.update({ where: { id: inv.id }, data: { status: "PAID" } });
      expect(await code(setCreditHold({ tenantId: t.id, clientId: client.id, hold: true }))).toBe("remark_required");
      await setCreditHold({ tenantId: t.id, clientId: client.id, hold: true, reason: "Cheque bounced" });
      await runCollections(new Date(due.getTime() + 30 * DAY), { tenantId: t.id });
      expect((await prisma.client.findUniqueOrThrow({ where: { id: client.id } })).creditHoldReason).toBe("Cheque bounced");
      await setCreditHold({ tenantId: t.id, clientId: client.id, hold: false });
      expect((await prisma.client.findUniqueOrThrow({ where: { id: client.id } })).creditHoldAt).toBeNull();
    });
  });
});
