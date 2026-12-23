import type { TenantStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { failedActivityWhere } from "@/lib/activity/status";
import { tenantEntitlements, usageFor } from "@/lib/billing/limits";
import { aiCreditsLimit } from "@/lib/tenant/entitlements";
import { formatNaira, ZERO } from "@/lib/billing/money";
import { CONSOLE_ACTION_INFO, consoleActionsFor } from "./tenant-actions";
import { listApprovals } from "./four-eyes";
import { listTenantNotes, NOTE_KIND_LABEL, type TenantNote } from "./notes";

/**
 * CON-003: tenant 360° for the console (todov1/22 §2.2): lifecycle and the
 * actions allowed now, pending four-eyes requests, plan and billing, usage
 * against limits, a health score and the lifecycle history. Platform context
 * must be bound (requirePlatformPage / requirePlatformActor).
 */

export type HealthInput = {
  status: TenantStatus;
  readOnly: boolean;
  subscriptionStatus: string | null;
  lastLoginAt: Date | null;
  failedActions7d: number;
  overdueInvoices: number;
  openCriticalFindings: number;
  /** Highest usage / limit ratio across limited resources (0..n), null when nothing is limited. */
  peakUsageRatio: number | null;
};
export type Health = { score: number; grade: "good" | "watch" | "at_risk"; signals: string[] };

/** Pure: a simple, explainable 0–100 score. Each signal names what took points off. */
export function tenantHealth(h: HealthInput, now = new Date()): Health {
  let score = 100;
  const signals: string[] = [];
  const take = (points: number, why: string) => {
    score -= points;
    signals.push(why);
  };
  if (h.status !== "ACTIVE") take(60, `Workspace is ${h.status.toLowerCase().replace(/_/g, " ")}`);
  if (h.readOnly) take(20, "Workspace is read-only");
  if (h.subscriptionStatus === "PAST_DUE") take(20, "Subscription is past due");
  else if (h.subscriptionStatus === "SUSPENDED" || h.subscriptionStatus === "TRIAL_EXPIRED") take(30, `Subscription is ${h.subscriptionStatus.toLowerCase().replace(/_/g, " ")}`);
  if (h.overdueInvoices > 0) take(Math.min(20, 10 * h.overdueInvoices), `${h.overdueInvoices} overdue invoice${h.overdueInvoices === 1 ? "" : "s"}`);
  const idleDays = h.lastLoginAt ? Math.floor((now.getTime() - h.lastLoginAt.getTime()) / 86_400_000) : null;
  if (idleDays === null) take(15, "Nobody has signed in yet");
  else if (idleDays >= 14) take(20, `No sign-in for ${idleDays} days`);
  else if (idleDays >= 7) take(10, `No sign-in for ${idleDays} days`);
  if (h.failedActions7d >= 20) take(10, `${h.failedActions7d} failed actions in 7 days`);
  if (h.openCriticalFindings > 0) take(Math.min(15, 5 * h.openCriticalFindings), `${h.openCriticalFindings} open critical data finding${h.openCriticalFindings === 1 ? "" : "s"}`);
  if (h.peakUsageRatio !== null && h.peakUsageRatio >= 1) take(5, "At or over a plan limit (upsell)");
  score = Math.max(0, Math.min(100, score));
  return { score, grade: score >= 75 ? "good" : score >= 45 ? "watch" : "at_risk", signals };
}

const USAGE_KEYS = ["stations", "trucks", "users", "clients"] as const;

function staffName(u: { email: string; firstName: string | null; lastName: string | null }) {
  return `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email;
}

export async function loadTenant360(tenantId: string, now = new Date()) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, slug: true, name: true, status: true, statusReason: true, suspendedAt: true, archivedAt: true, readOnlyAt: true, deletionDueAt: true, createdAt: true, trialEndsAt: true },
  });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);

  // CON-003: AI credits this month (successful calls), counted the way the AI gateway counts them.
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [sub, invoices, credit, lastLogin, failedActions7d, openCriticalFindings, transitions, approvals, entitlements, usage, notes, tickets, creditEntries, aiLimit, aiUsed] = await Promise.all([
    prisma.billingSubscription.findUnique({ where: { tenantId }, include: { planVersion: { include: { plan: true } } } }),
    prisma.billingInvoice.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 8 }),
    prisma.tenantCreditEntry.aggregate({ where: { tenantId }, _sum: { amountKobo: true } }),
    prisma.tenantUser.aggregate({ where: { tenantId }, _max: { lastLoginAt: true } }),
    prisma.activityLog.count({ where: { tenantId, createdAt: { gte: weekAgo }, ...failedActivityWhere() } }),
    prisma.integrityFinding.count({ where: { tenantId, resolvedAt: null, severity: "critical" } }),
    prisma.stateTransition.findMany({ where: { tenantId, aggregateType: { in: ["Tenant", "TenantAccess"] }, aggregateId: tenantId }, orderBy: { createdAt: "desc" }, take: 25 }),
    listApprovals({ tenantId, take: 20 }, now),
    tenantEntitlements(tenantId),
    Promise.all(USAGE_KEYS.map((k) => usageFor(tenantId, k))),
    listTenantNotes(tenantId, 50),
    prisma.supportTicket.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, number: true, subject: true, status: true, priority: true, channel: true, createdAt: true, resolvedAt: true } }),
    prisma.tenantCreditEntry.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, type: true, amountKobo: true, note: true, createdById: true, createdAt: true } }),
    aiCreditsLimit(tenantId),
    prisma.aiInteraction.count({ where: { tenantId, ok: true, createdAt: { gte: monthStart } } }),
  ]);

  const limits = USAGE_KEYS.map((key, i) => ({ key, used: usage[i], limit: entitlements ? entitlements[key] : null }));
  const ratios = limits.filter((l) => l.limit !== null && l.limit > 0).map((l) => l.used / (l.limit as number));
  const overdue = invoices.filter((i) => (i.status === "OPEN" || i.status === "PARTIALLY_PAID") && i.dueAt && i.dueAt.getTime() < now.getTime());

  const staffIds = [...new Set([...transitions.map((t) => t.actorId), ...creditEntries.map((c) => c.createdById)].filter((v): v is string => !!v && !v.includes(":")))];
  const staff = staffIds.length ? await prisma.platformUser.findMany({ where: { id: { in: staffIds } }, select: { id: true, email: true, firstName: true, lastName: true } }) : [];
  const who = new Map(staff.map((s) => [s.id, staffName(s)]));

  const readOnly = !!tenant.readOnlyAt;
  const health = tenantHealth(
    {
      status: tenant.status,
      readOnly,
      subscriptionStatus: sub?.status ?? null,
      lastLoginAt: lastLogin._max.lastLoginAt ?? null,
      failedActions7d,
      overdueInvoices: overdue.length,
      openCriticalFindings,
      peakUsageRatio: ratios.length ? Math.max(...ratios) : null,
    },
    now,
  );

  const creditKobo = credit._sum.amountKobo ?? ZERO;
  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, createdAt: tenant.createdAt.toISOString() },
    lifecycle: {
      status: tenant.status,
      statusReason: tenant.statusReason,
      suspendedAt: tenant.suspendedAt?.toISOString() ?? null,
      archivedAt: tenant.archivedAt?.toISOString() ?? null,
      readOnlyAt: tenant.readOnlyAt?.toISOString() ?? null,
      deletionDueAt: tenant.deletionDueAt?.toISOString() ?? null,
      actions: consoleActionsFor(tenant.status, readOnly).map((a) => ({ action: a, ...CONSOLE_ACTION_INFO[a] })),
    },
    approvals,
    history: transitions.map((t) => ({
      id: t.id,
      action: t.action,
      fromState: t.fromState,
      toState: t.toState,
      reason: t.reason,
      actor: t.actorId ? (who.get(t.actorId) ?? t.actorId) : "System",
      at: t.createdAt.toISOString(),
    })),
    billing: {
      subscription: sub && {
        status: sub.status,
        planCode: sub.planVersion.plan.code,
        planName: sub.planVersion.plan.name,
        planVersion: sub.planVersion.version,
        trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
        currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      },
      legacyTrialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
      credit: formatNaira(creditKobo),
      overdueCount: overdue.length,
      overdueTotal: formatNaira(overdue.reduce((a, i) => a + (i.totalKobo - i.amountPaidKobo), ZERO)),
      invoices: invoices.map((i) => ({
        id: i.id,
        number: i.number,
        kind: i.kind,
        status: i.status,
        total: formatNaira(i.totalKobo),
        paid: formatNaira(i.amountPaidKobo),
        dueAt: i.dueAt?.toISOString() ?? null,
        createdAt: i.createdAt.toISOString(),
      })),
    },
    // AI credits are shown with the limits but do not count towards the health score.
    usage: [...limits.map((l) => ({ ...l, key: l.key as string })), { key: "aiCredits", used: aiUsed, limit: aiLimit }],
    health,
    notes,
    timeline: buildTimeline({
      notes,
      history: transitions.map((t) => ({ id: t.id, action: t.action, fromState: t.fromState, toState: t.toState, reason: t.reason, actor: t.actorId ? (who.get(t.actorId) ?? t.actorId) : "System", at: t.createdAt })),
      tickets,
      invoices,
      credits: creditEntries.map((c) => ({ ...c, actor: c.createdById ? (who.get(c.createdById) ?? null) : null })),
    }),
  };
}

export type TimelineItem = { id: string; at: string; type: "note" | "ticket" | "lifecycle" | "invoice" | "payment" | "credit"; title: string; detail: string | null; actor: string | null; href: string | null; pinned?: boolean };

const words = (s: string) => s.replace(/_/g, " ").toLowerCase();

/**
 * CON-003: one timeline for the 360 view, newest first: staff notes, support
 * tickets, lifecycle changes and billing events (invoices issued and paid,
 * credit entries). Pure, so the order and wording are easy to test.
 */
export function buildTimeline(src: {
  notes: TenantNote[];
  history: { id: string; action: string; fromState: string | null; toState: string; reason: string | null; actor: string; at: Date }[];
  tickets: { id: string; number: number; subject: string; status: string; priority: string; channel: string; createdAt: Date; resolvedAt: Date | null }[];
  invoices: { id: string; number: string | null; kind: string; status: string; totalKobo: bigint; issuedAt: Date | null; paidAt: Date | null; createdAt: Date }[];
  credits: { id: string; type: string; amountKobo: bigint; note: string | null; actor: string | null; createdAt: Date }[];
}, limit = 80): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const n of src.notes) items.push({ id: `note:${n.id}`, at: n.createdAt, type: "note", title: `${NOTE_KIND_LABEL[n.kind]}${n.pinned ? " (pinned)" : ""}`, detail: n.body, actor: n.author, href: null, pinned: n.pinned });
  for (const h of src.history) items.push({ id: `life:${h.id}`, at: h.at.toISOString(), type: "lifecycle", title: `${words(h.action)}: ${h.fromState ? `${words(h.fromState)} → ` : ""}${words(h.toState)}`, detail: h.reason, actor: h.actor, href: null });
  for (const t of src.tickets) {
    items.push({ id: `ticket:${t.id}`, at: t.createdAt.toISOString(), type: "ticket", title: `Ticket #${t.number} opened (${words(t.channel)}, ${words(t.priority)})`, detail: t.subject, actor: null, href: "/support" });
    if (t.resolvedAt) items.push({ id: `ticket-done:${t.id}`, at: t.resolvedAt.toISOString(), type: "ticket", title: `Ticket #${t.number} resolved`, detail: t.subject, actor: null, href: "/support" });
  }
  for (const i of src.invoices) {
    const label = i.number ?? "Draft invoice";
    items.push({ id: `inv:${i.id}`, at: (i.issuedAt ?? i.createdAt).toISOString(), type: "invoice", title: `${label} issued (${words(i.kind)})`, detail: `${formatNaira(i.totalKobo)} · ${words(i.status)}`, actor: null, href: null });
    if (i.paidAt) items.push({ id: `paid:${i.id}`, at: i.paidAt.toISOString(), type: "payment", title: `${label} paid`, detail: formatNaira(i.totalKobo), actor: null, href: null });
  }
  for (const c of src.credits) items.push({ id: `credit:${c.id}`, at: c.createdAt.toISOString(), type: "credit", title: `Credit ${words(c.type)}: ${formatNaira(c.amountKobo)}`, detail: c.note, actor: c.actor, href: null });
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
}

export type Tenant360 = Awaited<ReturnType<typeof loadTenant360>>;
