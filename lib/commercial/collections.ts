import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { formatDate, formatMoney } from "@/lib/format";
import { REMINDER_DAYS, daysPastDue, reminderStage, shouldHold } from "./dunning-rules";

/**
 * FIN-003 (W6): payment reminders and credit holds for postpaid clients.
 * Worker-safe (no next/*). Reminders are sent at most once per stage; holds
 * placed by this job lift on their own once nothing is overdue, manual holds
 * stay until someone releases them.
 */
const OVERDUE_STATUSES = ["OVERDUE", "PART_PAID", "ISSUED", "UNPAID"] as const;

const name = (c: { companyName: string | null; firstName: string | null; lastName: string | null }) =>
  c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "there";

export async function runCollections(now = new Date(), scope: { tenantId?: string } = {}) {
  const open = await prisma.clientInvoice.findMany({
    where: { status: { in: [...OVERDUE_STATUSES] }, dueAt: { not: null }, ...(scope.tenantId ? { tenantId: scope.tenantId } : {}) },
    select: {
      id: true, tenantId: true, clientId: true, invoiceNumber: true, dueAt: true, totalAmount: true, amountPaid: true, remindersSent: true,
      client: { select: { email: true, companyName: true, firstName: true, lastName: true } },
      tenant: { select: { name: true } },
    },
    take: 10_000,
  });

  let reminders = 0;
  for (const inv of open) {
    const stage = reminderStage(inv.dueAt!, now);
    if (stage <= inv.remindersSent) continue;
    // Claim the stage first so a concurrent run can't send it twice.
    const claimed = await prisma.clientInvoice.updateMany({ where: { id: inv.id, remindersSent: inv.remindersSent }, data: { remindersSent: stage, lastReminderAt: now } });
    if (!claimed.count) continue;
    const owed = Number(inv.totalAmount) - Number(inv.amountPaid);
    const days = daysPastDue(inv.dueAt!, now);
    const title = `Invoice ${inv.invoiceNumber} is ${days} day${days === 1 ? "" : "s"} overdue`;
    await sendEmail({
      to: inv.client.email,
      subject: `${inv.tenant.name}: ${title}`,
      html: notificationEmail({
        name: name(inv.client),
        title,
        body: `${formatMoney(owed)} is still owed on invoice ${inv.invoiceNumber}, which was due on ${formatDate(inv.dueAt!)}.\nPlease pay ${inv.tenant.name} by transfer or at the station, quoting ${inv.invoiceNumber}, or contact them if you think this is wrong.${stage === REMINDER_DAYS.length ? "\nThis is the final reminder; fuelling on credit is on hold until the account is settled." : ""}`,
        moduleLabel: "Billing",
      }),
    });
    reminders++;
  }

  // Holds: per postpaid client, from the open invoices' due dates.
  const clients = await prisma.client.findMany({
    where: { billingModel: "POSTPAID", ...(scope.tenantId ? { tenantId: scope.tenantId } : {}), OR: [{ creditHoldAt: null }, { creditHoldSource: "AUTO" }] },
    select: { id: true, creditHoldAt: true, holdAfterDays: true },
    take: 10_000,
  });
  const dueByClient = new Map<string, Date[]>();
  for (const inv of open) dueByClient.set(inv.clientId, [...(dueByClient.get(inv.clientId) ?? []), inv.dueAt!]);
  let held = 0;
  let released = 0;
  for (const c of clients) {
    const hold = shouldHold(dueByClient.get(c.id) ?? [], now, c.holdAfterDays);
    if (hold && !c.creditHoldAt) {
      await prisma.client.update({ where: { id: c.id }, data: { creditHoldAt: now, creditHoldSource: "AUTO", creditHoldReason: `An invoice is ${c.holdAfterDays} or more days overdue.` } });
      held++;
    } else if (!hold && c.creditHoldAt) {
      await prisma.client.update({ where: { id: c.id }, data: { creditHoldAt: null, creditHoldSource: null, creditHoldReason: null } });
      released++;
    }
  }
  return { reminders, held, released };
}

/** Manual hold or release from the client's page (owner or client managers). */
export async function setCreditHold(input: { tenantId: string; clientId: string; hold: boolean; reason?: string; now?: Date }) {
  const c = await prisma.client.findFirst({ where: { id: input.clientId, tenantId: input.tenantId }, select: { id: true } });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  if (input.hold && !input.reason?.trim()) throw new DomainError(400, "remark_required", "Say why the account is on hold.");
  return prisma.client.update({
    where: { id: c.id },
    data: input.hold
      ? { creditHoldAt: input.now ?? new Date(), creditHoldSource: "MANUAL", creditHoldReason: input.reason!.trim() }
      : { creditHoldAt: null, creditHoldSource: null, creditHoldReason: null },
    select: { id: true, creditHoldAt: true, creditHoldReason: true, creditHoldSource: true },
  });
}
