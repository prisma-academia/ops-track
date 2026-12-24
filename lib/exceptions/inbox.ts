import { prisma } from "@/lib/db/client";
import type { ExceptionSeverity, TicketCategory, TicketStatus } from "@/lib/generated/prisma/client";
import { ACTIVE_EXCEPTION_STATUSES, SLA_HOURS, effectiveDueAt, isOverdue } from "./rules";
import { exceptionMachine } from "./service";

const SEVERITIES = Object.keys(SLA_HOURS) as ExceptionSeverity[];
const RANK: Record<ExceptionSeverity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

export type InboxFilters = { status?: string | null; severity?: string | null; category?: string | null; stationId?: string | null; ownerId?: string | null; overdue?: boolean };

/**
 * EXC-001: the exceptions inbox. Default: everything not closed (including
 * escalated and awaiting verification), overdue first, then most severe,
 * then nearest deadline.
 */
export async function listExceptions(scope: { tenantId: string; userId: string; orgId: string | null }, f: InboxFilters = {}, now = new Date()) {
  const severity = f.severity as ExceptionSeverity | null | undefined;
  const rows = await prisma.ticket.findMany({
    where: {
      tenantId: scope.tenantId,
      status: f.status ? (f.status as TicketStatus) : { in: [...ACTIVE_EXCEPTION_STATUSES, "ESCALATED", "RESOLVED"] as TicketStatus[] },
      ...(severity && SEVERITIES.includes(severity) ? { severity } : {}),
      ...(f.category ? { category: f.category as TicketCategory } : {}),
      ...(f.stationId ? { stationId: f.stationId } : {}),
      ...(f.ownerId ? { ownerId: f.ownerId === "me" ? scope.userId : f.ownerId } : {}),
      ...(scope.orgId ? { station: { organizationId: scope.orgId } } : {}),
    },
    select: {
      id: true, title: true, category: true, status: true, severity: true, createdAt: true, dueAt: true,
      escalationLevel: true, resolutionType: true, resolvedById: true, remark: true,
      station: { select: { id: true, name: true } },
      owner: { select: { id: true, firstName: true, lastName: true } },
      // EXC-002: the pump an equipment fault keeps out of service.
      pump: { select: { id: true, name: true, status: true } },
      // US-4.4: who a shortage resolved as STAFF_RECEIVABLE is charged to.
      chargedTo: { select: { id: true, firstName: true, lastName: true } },
      chargedAmount: true,
    },
    orderBy: { createdAt: "asc" },
    take: 2000,
  });
  let items = rows.map((r) => ({
    ...r,
    chargedAmount: r.chargedAmount == null ? null : Number(r.chargedAmount),
    dueAt: effectiveDueAt(r),
    overdue: isOverdue(r, now) || r.status === "ESCALATED",
    actions: exceptionMachine.allowed(r.status).filter((a) => a !== "escalate"),
  }));
  if (f.overdue) items = items.filter((r) => r.overdue);
  items.sort((a, b) => Number(b.overdue) - Number(a.overdue) || RANK[a.severity] - RANK[b.severity] || a.dueAt.getTime() - b.dueAt.getTime());
  const counts = {
    total: items.length,
    overdue: items.filter((r) => r.overdue).length,
    awaitingVerification: items.filter((r) => r.status === "RESOLVED").length,
  };
  return { items, counts };
}

export type InboxItem = Awaited<ReturnType<typeof listExceptions>>["items"][number];
