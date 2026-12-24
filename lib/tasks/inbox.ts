import type { TicketStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { hasPermission, PERMISSIONS, type PermissionKey, type TenantActor } from "@/lib/auth/permissions";
import { ACTIVE_EXCEPTION_STATUSES } from "@/lib/exceptions/rules";
import { DOC_WARN_DAYS, fleetExceptions } from "@/lib/exceptions/fleet";
import { periodChecklist, periodOf } from "@/lib/finance/periods";
import { getTenantPolicy } from "@/lib/tenant/policy";

/** Bank lines unmatched longer than this are flagged (UX-004 finance home). */
export const BANK_LINE_STALE_DAYS = 7;
/** Last month still open after this day of the month is flagged. */
export const CLOSE_DUE_DAY = 10;

/** A trip still in transit this many days after dispatch is "at risk" (`11` §3.3 FL-1). */
export const TRIP_AT_RISK_DAYS = 3;

/**
 * UX-004: "what needs me today". One list of things waiting on this person,
 * built from what they're allowed to act on and their organisation scope.
 * Each task links to the screen where it gets done. Counts only, no data
 * beyond what that screen already shows.
 */
export type Task = {
  key: string;
  title: string;
  detail: string;
  count: number;
  href: string;
  tone: "critical" | "warning" | "normal";
  /** When the oldest item started waiting, for sorting and "waiting since". */
  since: Date | null;
};

type Actor = Pick<TenantActor, "kind" | "tenantId" | "userId" | "isOwner" | "permissions">;
const can = (a: Actor, key: PermissionKey) => hasPermission(a as TenantActor, key);

export async function tasksFor(actor: Actor, scope: { orgId: string | null; modules: string[] }, now = new Date()): Promise<Task[]> {
  const t = actor.tenantId;
  const station = scope.orgId ? { station: { organizationId: scope.orgId } } : {};
  const stationMod = scope.modules.includes("STATION");
  const jobs: Array<Promise<Task | null>> = [];
  const add = (p: Promise<Task | null>) => jobs.push(p);

  if (stationMod && (can(actor, PERMISSIONS.TENANT_TICKETS_READ.key) || can(actor, PERMISSIONS.TENANT_TICKETS_WRITE.key))) {
    const active = { tenantId: t, status: { in: [...ACTIVE_EXCEPTION_STATUSES, "ESCALATED"] as TicketStatus[] }, ...station };
    add(prisma.ticket.aggregate({ where: { ...active, ownerId: actor.userId }, _count: true, _min: { createdAt: true } }).then(async (r) => {
      if (!r._count) return null;
      const late = await prisma.ticket.count({ where: { ...active, ownerId: actor.userId, OR: [{ dueAt: { lt: now } }, { status: "ESCALATED" }] } });
      return { key: "exceptions-mine", title: "Exceptions assigned to you", detail: late ? `${late} past due` : "Within their deadline", count: r._count, href: "/admin/command/exceptions", tone: late ? "critical" : "warning", since: r._min.createdAt };
    }));
    if (can(actor, PERMISSIONS.TENANT_TICKETS_WRITE.key)) {
      add(prisma.ticket.aggregate({ where: { ...active, ownerId: null }, _count: true, _min: { createdAt: true } }).then((r) =>
        r._count ? { key: "exceptions-unowned", title: "Exceptions nobody owns", detail: "Take one or assign it", count: r._count, href: "/admin/command/exceptions", tone: "warning", since: r._min.createdAt } : null));
      add(prisma.ticket.aggregate({ where: { tenantId: t, status: "RESOLVED", NOT: { resolvedById: actor.userId }, ...station }, _count: true, _min: { resolvedAt: true } }).then((r) =>
        r._count ? { key: "exceptions-verify", title: "Resolved exceptions to verify", detail: "Someone else fixed them; check and close", count: r._count, href: "/admin/command/exceptions", tone: "normal", since: r._min.resolvedAt } : null));
    }
  }

  if (stationMod && can(actor, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key)) {
    add(prisma.stationDay.aggregate({ where: { tenantId: t, status: { in: ["SUBMITTED", "UNDER_REVIEW"] }, ...station }, _count: true, _min: { submittedAt: true } }).then((r) =>
      r._count ? { key: "days-review", title: "Station days to review", detail: "Submitted and waiting for approval", count: r._count, href: "/admin/command/approvals", tone: r._min.submittedAt && now.getTime() - r._min.submittedAt.getTime() > 86_400_000 ? "critical" : "warning", since: r._min.submittedAt } : null));
  }
  if (stationMod && can(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)) {
    add(prisma.stationDay.aggregate({ where: { tenantId: t, status: "RETURNED", ...station }, _count: true, _min: { businessDate: true } }).then((r) =>
      r._count ? { key: "days-returned", title: "Station days sent back", detail: "Fix what the reviewer asked and resubmit", count: r._count, href: "/admin/command/approvals", tone: "critical", since: r._min.businessDate } : null));
  }

  if (stationMod && can(actor, PERMISSIONS.TENANT_PRICES_WRITE.key)) {
    add(prisma.priceChange.aggregate({ where: { tenantId: t, status: "PROPOSED", NOT: { proposedById: actor.userId }, ...station }, _count: true, _min: { createdAt: true } }).then((r) =>
      r._count ? { key: "prices-approve", title: "Price changes to approve", detail: "Proposed by a colleague", count: r._count, href: "/admin/station/prices", tone: "warning", since: r._min.createdAt } : null));
  }

  if (stationMod && can(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) {
    add(prisma.client.count({ where: { tenantId: t, accountStage: "UNDER_REVIEW" } }).then((n): Task | null =>
      n ? { key: "clients-review", title: "Client applications to review", detail: "Check their documents and set terms", count: n, href: "/admin/station/clients?stage=review", tone: "warning", since: null } : null));
    add(prisma.clientFuelOrder.aggregate({ where: { tenantId: t, status: "APPROVED", ...station }, _count: true, _min: { decidedAt: true } }).then((r) =>
      r._count ? { key: "fills-ready", title: "Approved fills to pump", detail: "The client said yes; record them at the terminal", count: r._count, href: "/admin/station/clients/dispense", tone: "critical", since: r._min.decidedAt } : null));
    // Q8 (COM-002): a colleague's void above the policy amount waits for a second person.
    add(prisma.clientFuelOrder.aggregate({ where: { tenantId: t, status: "DISPENSED", voidRequestedById: { not: null }, NOT: { voidRequestedById: actor.userId }, ...station }, _count: true, _min: { voidRequestedAt: true } }).then((r) =>
      r._count ? { key: "fill-voids-approve", title: "Fill voids to approve", detail: "A colleague asked to void a large client fill", count: r._count, href: "/admin/station/clients/dispense", tone: "warning", since: r._min.voidRequestedAt } : null));
  }
  if (stationMod && can(actor, PERMISSIONS.TENANT_CLIENTS_READ.key)) {
    add(prisma.clientInvoice.aggregate({ where: { tenantId: t, status: "OVERDUE" }, _count: true, _min: { dueAt: true }, _sum: { totalAmount: true, amountPaid: true } }).then((r) =>
      r._count ? { key: "invoices-overdue", title: "Overdue client invoices", detail: `₦${Math.round(Number(r._sum.totalAmount ?? 0) - Number(r._sum.amountPaid ?? 0)).toLocaleString("en-NG")} outstanding`, count: r._count, href: "/admin/finance/invoices", tone: "warning", since: r._min.dueAt } : null));
    add(prisma.clientInvoice.aggregate({ where: { tenantId: t, status: "DRAFT" }, _count: true, _min: { createdAt: true } }).then((r) =>
      r._count ? { key: "invoices-draft", title: "Draft invoices to issue", detail: "Check and send them to clients", count: r._count, href: "/admin/finance/invoices", tone: "normal", since: r._min.createdAt } : null));
  }

  // Fleet (FL-1 dispatch, FL-2 procurement, finance): incidents, documents, trips on the road too long, settlements.
  const fleetMod = scope.modules.includes("FLEET");
  if (fleetMod && can(actor, PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key)) {
    add(prisma.tripIncident.aggregate({ where: { tenantId: t, status: "OPEN" }, _count: true, _min: { occurredAt: true } }).then((r) =>
      r._count ? { key: "fleet-incidents", title: "Trip incidents to close", detail: "Record the outcome, the loss and any insurance claim", count: r._count, href: "/admin/command/exceptions", tone: "critical", since: r._min.occurredAt } : null));
    const cutoff = new Date(now.getTime() - TRIP_AT_RISK_DAYS * 86_400_000);
    add(prisma.transport.aggregate({ where: { tenantId: t, status: "IN_TRANSIT", createdAt: { lt: cutoff } }, _count: true, _min: { createdAt: true } }).then((r) =>
      r._count ? { key: "fleet-trips-late", title: "Trips on the road too long", detail: `Dispatched more than ${TRIP_AT_RISK_DAYS} days ago and not delivered`, count: r._count, href: "/admin/fleet/transports", tone: "warning", since: r._min.createdAt } : null));
  }
  if (fleetMod && (can(actor, PERMISSIONS.TENANT_FLEET_TRUCKS_WRITE.key) || can(actor, PERMISSIONS.TENANT_FLEET_DRIVERS_WRITE.key))) {
    add(fleetExceptions(t, now).then((rows): Task | null => {
      const docs = rows.filter((r) => r.source === "document_expiry");
      if (!docs.length) return null;
      const expired = docs.filter((d) => d.overdue).length;
      return {
        key: "fleet-documents", title: expired ? "Expired documents blocking dispatch" : "Documents expiring this week",
        detail: expired ? `${expired} expired; ${docs.length - expired} more expire within ${DOC_WARN_DAYS} days` : "Renew them before the truck or driver is blocked",
        count: docs.length, href: "/admin/command/exceptions", tone: expired ? "critical" : "warning",
        since: docs.reduce<Date | null>((m, d) => (m === null || d.dueAt < m ? d.dueAt : m), null),
      };
    }));
  }
  if (fleetMod && can(actor, PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key)) {
    add(prisma.tripSettlement.aggregate({ where: { tenantId: t, status: "COMPUTED" }, _count: true, _min: { computedAt: true } }).then((r) =>
      r._count ? { key: "fleet-settlements", title: "Trip settlements to approve", detail: "Check the fee and deductions, then approve so the transporter can be paid", count: r._count, href: "/admin/fleet/transports", tone: "normal", since: r._min.computedAt } : null));
  }

  // UX-004 follow-up, finance home: bank lines to match and last month still to close.
  if (can(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key)) {
    add(prisma.bankStatementLine.aggregate({ where: { tenantId: t, status: "UNMATCHED" }, _count: true, _min: { valueDate: true } }).then((r): Task | null => {
      if (!r._count) return null;
      const stale = r._min.valueDate && now.getTime() - r._min.valueDate.getTime() > BANK_LINE_STALE_DAYS * 86_400_000;
      return { key: "bank-unmatched", title: "Bank lines to match", detail: stale ? `Some are older than ${BANK_LINE_STALE_DAYS} days` : "Match them to sales, POS settlements or lodgements", count: r._count, href: "/admin/finance/bank-reconciliation", tone: stale ? "warning" : "normal", since: r._min.valueDate };
    }));
  }
  if (stationMod && can(actor, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key)) {
    add((async (): Promise<Task | null> => {
      if (!(await prisma.ledgerAccount.count({ where: { tenantId: t } }))) return null;
      const { timezone } = await getTenantPolicy(t, now);
      const current = periodOf(now, timezone);
      const [y, m] = current.split("-").map(Number);
      const last = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
      const row = await prisma.accountingPeriod.findUnique({ where: { tenantId_period: { tenantId: t, period: last } }, select: { status: true } });
      if (row?.status === "CLOSED") return null;
      const open = (await periodChecklist(t, last, timezone)).reduce((n, c) => n + c.open, 0);
      const late = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric" }).format(now)) > CLOSE_DUE_DAY;
      return {
        key: "period-close", title: `Close ${last}`, detail: open ? `${open} item${open === 1 ? "" : "s"} left on the checklist` : "The checklist is clear; close the month",
        count: Math.max(open, 1), href: "/admin/finance/close", tone: late ? "warning" : "normal", since: null,
      };
    })());
  }

  const TONE_ORDER = { critical: 0, warning: 1, normal: 2 } as const;
  return (await Promise.all(jobs))
    .filter((x): x is Task => x !== null)
    .sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity));
}
