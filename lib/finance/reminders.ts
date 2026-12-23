import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, hasPermission, type TenantActor } from "@/lib/auth/permissions";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { formatDate, formatMoney } from "@/lib/format";
import { daysPastDue } from "@/lib/commercial/dunning-rules";
import { payInstructionLines, paymentInstructions } from "./pay-instructions";

/**
 * FIN-003 / FIN-009: the payment reminder e-mail (used by the daily
 * collections job and by "Send reminder now" on the Collections worklist),
 * with where to pay and what to quote. Worker-safe (no next/*).
 */
export type ReminderInvoice = {
  tenantId: string;
  clientId: string;
  invoiceNumber: string;
  dueAt: Date;
  totalAmount: unknown;
  amountPaid: unknown;
  client: { email: string; companyName: string | null; firstName: string | null; lastName: string | null };
  tenant: { name: string };
};

const clientName = (c: ReminderInvoice["client"]) => c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "there";

export async function sendReminderEmail(inv: ReminderInvoice, opts: { now?: Date; final?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const owed = Number(inv.totalAmount) - Number(inv.amountPaid);
  const days = daysPastDue(inv.dueAt, now);
  const title = days > 0
    ? `Invoice ${inv.invoiceNumber} is ${days} day${days === 1 ? "" : "s"} overdue`
    : `Invoice ${inv.invoiceNumber} is due on ${formatDate(inv.dueAt)}`;
  const pay = await paymentInstructions(inv.tenantId, inv.clientId);
  const howToPay = payInstructionLines(pay, inv.invoiceNumber);
  const body = [
    `${formatMoney(owed)} is still owed on invoice ${inv.invoiceNumber}, ${days > 0 ? "which was due" : "due"} on ${formatDate(inv.dueAt)}.`,
    ...(howToPay.length ? howToPay : [`Please pay ${inv.tenant.name} by transfer or at the station, quoting ${inv.invoiceNumber}.`]),
    "Contact us if you think this is wrong.",
    ...(opts.final ? ["This is the final reminder; fuelling on credit is on hold until the account is settled."] : []),
  ].join("\n");
  await sendEmail({
    to: inv.client.email,
    subject: `${inv.tenant.name}: ${title}`,
    html: notificationEmail({ name: clientName(inv.client), title, body, moduleLabel: "Billing" }),
  });
  return { title };
}

/** Minimum gap between two reminders for one invoice, so a click can't spam the client. */
export const REMINDER_COOLDOWN_HOURS = 24;

const REMINDABLE = ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE"] as const;

/** FIN-003: "Send reminder now" for one unpaid issued invoice. Doesn't change the job's reminder stage. */
export async function sendReminderNow(actor: TenantActor, invoiceId: string, now = new Date()) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) throw new DomainError(403, "forbidden", "You need client rights to send reminders.");
  const inv = await prisma.clientInvoice.findFirst({
    where: { id: invoiceId, tenantId: actor.tenantId },
    select: {
      id: true, tenantId: true, clientId: true, invoiceNumber: true, status: true, dueAt: true, totalAmount: true, amountPaid: true, lastReminderAt: true,
      client: { select: { email: true, companyName: true, firstName: true, lastName: true } },
      tenant: { select: { name: true } },
    },
  });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  if (!(REMINDABLE as readonly string[]).includes(inv.status) || !inv.dueAt) throw new DomainError(409, "invalid_transition", "Only issued, unpaid invoices get reminders.");
  if (!(Number(inv.totalAmount) - Number(inv.amountPaid) > 0)) throw new DomainError(409, "invalid_transition", "Nothing is owed on this invoice.");
  if (!inv.client.email) throw new DomainError(409, "no_email", "This client has no e-mail address.");
  const since = new Date(now.getTime() - REMINDER_COOLDOWN_HOURS * 3_600_000);
  // Claim the send first so two clicks can't both send.
  const claimed = await prisma.clientInvoice.updateMany({
    where: { id: inv.id, tenantId: actor.tenantId, OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: since } }] },
    data: { lastReminderAt: now },
  });
  if (!claimed.count) throw new DomainError(409, "reminder_too_soon", `A reminder went out in the last ${REMINDER_COOLDOWN_HOURS} hours. Try again later.`);
  try {
    await sendReminderEmail({ ...inv, dueAt: inv.dueAt }, { now });
  } catch (e) {
    await prisma.clientInvoice.updateMany({ where: { id: inv.id, tenantId: actor.tenantId, lastReminderAt: now }, data: { lastReminderAt: inv.lastReminderAt } });
    throw e;
  }
  return { invoiceId: inv.id, sentTo: inv.client.email, sentAt: now.toISOString() };
}
