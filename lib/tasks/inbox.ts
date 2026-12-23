import type { TicketStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { hasPermission, PERMISSIONS, type PermissionKey, type TenantActor } from "@/lib/auth/permissions";
import { ACTIVE_EXCEPTION_STATUSES } from "@/lib/exceptions/rules";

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
      return { key: "exceptions-mine", title: "Exceptions assigned to you", detail: late ? `${late} past due` : "Within their deadline", count: r._count, href: "/admin/station/exceptions", tone: late ? "critical" : "warning", since: r._min.createdAt };
    }));
    if (can(actor, PERMISSIONS.TENANT_TICKETS_WRITE.key)) {
      add(prisma.ticket.aggregate({ where: { ...active, ownerId: null }, _count: true, _min: { createdAt: true } }).then((r) =>
        r._count ? { key: "exceptions-unowned", title: "Exceptions nobody owns", detail: "Take one or assign it", count: r._count, href: "/admin/station/exceptions", tone: "warning", since: r._min.createdAt } : null));
      add(prisma.ticket.aggregate({ where: { tenantId: t, status: "RESOLVED", NOT: { resolvedById: actor.userId }, ...station }, _count: true, _min: { resolvedAt: true } }).then((r) =>
        r._count ? { key: "exceptions-verify", title: "Resolved exceptions to verify", detail: "Someone else fixed them; check and close", count: r._count, href: "/admin/station/exceptions", tone: "normal", since: r._min.resolvedAt } : null));
    }
  }

  if (stationMod && can(actor, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key)) {
    add(prisma.stationDay.aggregate({ where: { tenantId: t, status: { in: ["SUBMITTED", "UNDER_REVIEW"] }, ...station }, _count: true, _min: { submittedAt: true } }).then((r) =>
      r._count ? { key: "days-review", title: "Station days to review", detail: "Submitted and waiting for approval", count: r._count, href: "/admin/station/day-review", tone: r._min.submittedAt && now.getTime() - r._min.submittedAt.getTime() > 86_400_000 ? "critical" : "warning", since: r._min.submittedAt } : null));
  }
  if (stationMod && can(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)) {
    add(prisma.stationDay.aggregate({ where: { tenantId: t, status: "RETURNED", ...station }, _count: true, _min: { businessDate: true } }).then((r) =>
      r._count ? { key: "days-returned", title: "Station days sent back", detail: "Fix what the reviewer asked and resubmit", count: r._count, href: "/admin/station/day-review", tone: "critical", since: r._min.businessDate } : null));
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
  }
  if (stationMod && can(actor, PERMISSIONS.TENANT_CLIENTS_READ.key)) {
    add(prisma.clientInvoice.aggregate({ where: { tenantId: t, status: "OVERDUE" }, _count: true, _min: { dueAt: true }, _sum: { totalAmount: true, amountPaid: true } }).then((r) =>
      r._count ? { key: "invoices-overdue", title: "Overdue client invoices", detail: `₦${Math.round(Number(r._sum.totalAmount ?? 0) - Number(r._sum.amountPaid ?? 0)).toLocaleString("en-NG")} outstanding`, count: r._count, href: "/admin/station/clients/invoices", tone: "warning", since: r._min.dueAt } : null));
    add(prisma.clientInvoice.aggregate({ where: { tenantId: t, status: "DRAFT" }, _count: true, _min: { createdAt: true } }).then((r) =>
      r._count ? { key: "invoices-draft", title: "Draft invoices to issue", detail: "Check and send them to clients", count: r._count, href: "/admin/station/clients/invoices", tone: "normal", since: r._min.createdAt } : null));
  }

  const TONE_ORDER = { critical: 0, warning: 1, normal: 2 } as const;
  return (await Promise.all(jobs))
    .filter((x): x is Task => x !== null)
    .sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || (a.since?.getTime() ?? Infinity) - (b.since?.getTime() ?? Infinity));
}
