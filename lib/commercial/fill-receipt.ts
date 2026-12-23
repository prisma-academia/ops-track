import { prisma } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { formatMoney } from "@/lib/format";
import { tenantTimeZone } from "./fuel-authorisation";

/**
 * COM-002 (W5 last step, L14 Dispensed → Receipted): the client admin gets a
 * receipt for every fill on their account (litres, price, station, time,
 * balance), and a notice when a supervisor voids one. E-mail for now;
 * WhatsApp/SMS once those channels are wired for clients. Sent from the
 * outbox (enqueued in the transaction that records the fill), so the pump
 * never waits on the mail server and a failed send is retried.
 */
export const FILL_DISPENSED_EVENT = "ClientFillDispensed";
export const FILL_VOIDED_EVENT = "ClientFillVoided";
type Event = { aggregateId: string | null };

/** Outbox subscriber: receipt for a dispensed fill. */
export async function deliverFillReceipt(event: Event) {
  if (event.aggregateId) await sendFillReceipt(event.aggregateId);
}
/** Outbox subscriber: tell the client a fill was voided. */
export async function deliverFillVoided(event: Event) {
  if (event.aggregateId) await notifyFillVoided(event.aggregateId);
}
const select = {
  id: true, tenantId: true, liters: true, productType: true, pricePerLiter: true, totalAmount: true, dispensedAt: true, createdAt: true, voidReason: true, authMethod: true,
  vehicle: { select: { plateNumber: true } },
  driver: { select: { fullName: true } },
  station: { select: { name: true } },
  client: { select: { email: true, companyName: true, firstName: true, billingModel: true, depositBalance: true, outstandingDebt: true, creditLimit: true } },
  tenant: { select: { name: true, settingsJson: true } },
} as const;

function balanceLine(c: { billingModel: "PREPAID" | "POSTPAID"; depositBalance: unknown; outstandingDebt: unknown; creditLimit: unknown }) {
  return c.billingModel === "PREPAID"
    ? `Prepaid balance now: ${formatMoney(Number(c.depositBalance))}.`
    : `Owed now: ${formatMoney(Number(c.outstandingDebt))} of a ${formatMoney(Number(c.creditLimit))} credit limit.`;
}

async function when(tenantId: string, at: Date) {
  const timeZone = await tenantTimeZone(tenantId);
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone }).format(at);
}

export async function sendFillReceipt(orderId: string) {
    const o = await prisma.clientFuelOrder.findUnique({ where: { id: orderId }, select });
    if (!o) return;
    const at = await when(o.tenantId, o.dispensedAt ?? o.createdAt);
    const title = `Receipt: ${Number(o.liters)} L ${o.productType} for ${o.vehicle.plateNumber}`;
    await sendEmail({
      to: o.client.email,
      subject: title,
      html: notificationEmail({
        name: o.client.companyName || o.client.firstName || "there",
        title,
        body: [
          `${o.station.name}, ${at}.`,
          `${Number(o.liters)} L of ${o.productType} at ₦${Number(o.pricePerLiter).toLocaleString("en-NG")}/L = ${formatMoney(Number(o.totalAmount))}${o.client.billingModel === "POSTPAID" ? " on credit" : ""}.`,
          `Driver: ${o.driver.fullName}${o.authMethod && o.authMethod !== "NONE" ? ` (checked by ${o.authMethod === "PIN" ? "PIN" : "rotating code"})` : ""}. Reference: ${o.id}.`,
          balanceLine(o.client),
          "If you did not expect this fill, contact the station straight away.",
        ].join("\n"),
        moduleLabel: o.tenant.name,
        brand: emailBrandFromTenant(o.tenant),
      }),
    });
}

export async function notifyFillVoided(orderId: string) {
    const o = await prisma.clientFuelOrder.findUnique({ where: { id: orderId }, select });
    if (!o) return;
    const at = await when(o.tenantId, o.dispensedAt ?? o.createdAt);
    const title = `Fill voided: ${Number(o.liters)} L ${o.productType} for ${o.vehicle.plateNumber}`;
    await sendEmail({
      to: o.client.email,
      subject: title,
      html: notificationEmail({
        name: o.client.companyName || o.client.firstName || "there",
        title,
        body: [
          `The fill at ${o.station.name} on ${at} (${formatMoney(Number(o.totalAmount))}, reference ${o.id}) was voided by the station.`,
          `Reason: ${o.voidReason ?? "not given"}.`,
          `The amount has been reversed on your account. ${balanceLine(o.client)}`,
        ].join("\n"),
        moduleLabel: o.tenant.name,
        brand: emailBrandFromTenant(o.tenant),
      }),
    });
}
