import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { formatMoney } from "@/lib/format";
import { urls } from "@/lib/hosts";
import { logger } from "@/lib/logger";
import { isFeatureEnabled } from "@/lib/ops/flags";
import { toWhatsAppNumber, whatsappAdapter } from "@/lib/comms/whatsapp";
import { whatsappText } from "@/lib/notifications/phone-channels";

/**
 * COM-004: a prepaid client chooses an amount; when its balance drops below
 * it, the account login gets one e-mail (and a WhatsApp message when the
 * adapter is configured and the flag is on, D-08). It is not sent again until
 * the balance has gone back up to the amount, so a busy day sends one alert,
 * not one per fill. Worker-safe (no next/*).
 */

export const LOW_BALANCE_MAX = 1_000_000_000;

export type LowBalanceSettings = { amount: number | null; alertedAt: string | null; billingModel: "PREPAID" | "POSTPAID"; balance: number };

export async function getLowBalanceSettings(tenantId: string, clientId: string): Promise<LowBalanceSettings> {
  const c = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { lowBalanceAlertAmount: true, lowBalanceAlertedAt: true, billingModel: true, depositBalance: true } });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  return {
    amount: c.lowBalanceAlertAmount === null ? null : Number(c.lowBalanceAlertAmount),
    alertedAt: c.lowBalanceAlertedAt?.toISOString() ?? null,
    billingModel: c.billingModel,
    balance: Number(c.depositBalance),
  };
}

/** Set (or with null, switch off) the alert amount. Prepaid accounts only. */
export async function setLowBalanceAmount(tenantId: string, clientId: string, amount: number | null) {
  const c = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { id: true, billingModel: true } });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  if (amount !== null && c.billingModel !== "PREPAID") throw new DomainError(409, "invalid_state", "Low-balance alerts are for prepaid accounts.");
  if (amount !== null && !(amount > 0 && amount <= LOW_BALANCE_MAX)) throw new DomainError(400, "validation_error", "Enter an amount above zero.");
  // A new amount starts fresh: the next check alerts if the balance is already below it.
  await prisma.client.update({ where: { id: c.id }, data: { lowBalanceAlertAmount: amount, lowBalanceAlertedAt: null } });
  await checkLowBalance(clientId);
  return getLowBalanceSettings(tenantId, clientId);
}

/**
 * Compare the balance with the alert amount: send the alert once when it is
 * below, re-arm it when it is back up. Call after anything that moves a
 * prepaid balance (fills, payments). Best-effort: never throws.
 */
export async function checkLowBalance(clientId: string, now = new Date()): Promise<"sent" | "rearmed" | "none"> {
  try {
    const c = await prisma.client.findUnique({
      where: { id: clientId },
      select: { id: true, tenantId: true, email: true, phone: true, companyName: true, firstName: true, billingModel: true, accountStage: true, status: true, depositBalance: true, lowBalanceAlertAmount: true, lowBalanceAlertedAt: true },
    });
    if (!c || c.lowBalanceAlertAmount === null || c.billingModel !== "PREPAID") return "none";
    const balance = Number(c.depositBalance);
    const amount = Number(c.lowBalanceAlertAmount);
    if (balance >= amount) {
      if (!c.lowBalanceAlertedAt) return "none";
      await prisma.client.updateMany({ where: { id: c.id, lowBalanceAlertedAt: { not: null } }, data: { lowBalanceAlertedAt: null } });
      return "rearmed";
    }
    if (c.lowBalanceAlertedAt || c.accountStage !== "ACTIVE" || c.status !== "ACTIVE") return "none";
    // Claim the alert first, so two fills finishing together send it once.
    const claimed = await prisma.client.updateMany({ where: { id: c.id, lowBalanceAlertedAt: null }, data: { lowBalanceAlertedAt: now } });
    if (!claimed.count) return "none";
    await sendLowBalanceAlert(c, balance, amount);
    return "sent";
  } catch (err) {
    logger.warn({ err, clientId }, "client_low_balance_check_failed");
    return "none";
  }
}

async function sendLowBalanceAlert(
  c: { id: string; tenantId: string; email: string; phone: string | null; companyName: string | null; firstName: string | null },
  balance: number,
  amount: number,
) {
  const tenant = await prisma.tenant.findUnique({ where: { id: c.tenantId } });
  if (!tenant) return;
  const title = `Low balance on your ${tenant.name} account`;
  const body = `Your prepaid balance is ${formatMoney(balance)}, below the ${formatMoney(amount)} you asked to be told about.\nPay money into your account so your drivers can keep fuelling. The Payments page in the client portal shows how to pay.`;
  const payments = urls.tenant(tenant.slug, "/c/payments");
  try {
    await sendEmail({
      to: c.email,
      subject: title,
      html: notificationEmail({ name: c.companyName || c.firstName || "there", title, body, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant), action: { label: "How to pay", url: payments } }),
    });
  } catch (err) {
    logger.warn({ err, tenantId: c.tenantId, clientId: c.id }, "client_low_balance_email_failed");
  }
  // WhatsApp through the adapter (D-08), only when configured and switched on.
  const to = toWhatsAppNumber(c.phone);
  const adapter = whatsappAdapter();
  if (!to || !adapter) return;
  try {
    if (!(await isFeatureEnabled(c.tenantId, "whatsapp"))) return;
    await adapter.sendText(to, whatsappText(title, `${body}\n${payments}`));
  } catch (err) {
    logger.warn({ err, tenantId: c.tenantId, clientId: c.id }, "client_low_balance_whatsapp_failed");
  }
}

/** Outbox subscriber on a dispensed fill: check the client's balance. */
export async function deliverLowBalanceCheck(event: { aggregateId: string | null }) {
  if (!event.aggregateId) return;
  const o = await prisma.clientFuelOrder.findUnique({ where: { id: event.aggregateId }, select: { clientId: true } });
  if (o) await checkLowBalance(o.clientId);
}
