import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import type { Prisma, SupportChannel, SupportTicketPriority, SupportTicketStatus } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { urls } from "@/lib/hosts";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { notifyInApp } from "@/lib/notifications/in-app";
import { toWhatsAppNumber, whatsappAdapter, WhatsAppSendError } from "@/lib/comms/whatsapp";
import { isFeatureEnabled } from "@/lib/ops/flags";

/**
 * CON-009: the support desk (todov1/22 §2.2).
 *
 *   in-app Help page ─┐
 *   inbound e-mail   ─┼─► SupportTicket (+ messages) ─► console inbox: assign,
 *   inbound WhatsApp ─┤                                 SLA timers, macros,
 *   staff logs a call ┘                                 internal notes, CSAT
 *
 * Replies go back the way the ticket came: in-app notice for the person who
 * raised it in the app (plus e-mail), e-mail for e-mail tickets, WhatsApp
 * through the adapter (D-08, Evolution for the pilot) for WhatsApp tickets.
 * Internal notes are never shown or sent to the requester.
 *
 * SLA targets come from the priority (wall-clock hours, see SLA_HOURS) and are
 * set when the ticket opens; changing the priority recomputes them from the
 * opening time. First response = the first staff reply that is not a note.
 * CON-009 (follow-up): the resolution clock pauses while the ticket waits on
 * the requester (PENDING); the paused time is added to resolutionDueAt when it
 * leaves PENDING (slaPausedMs keeps the total so a priority change keeps it).
 *
 * Tenant callers run in tenant context (the extension scopes tickets to the
 * workspace); console and inbound callers in platform context.
 */

export const TICKET_STATUSES = ["OPEN", "PENDING", "ON_HOLD", "RESOLVED", "CLOSED"] as const satisfies readonly SupportTicketStatus[];
export const TICKET_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const satisfies readonly SupportTicketPriority[];
const HOUR = 3_600_000;

/** Hours to first response and to resolution, per priority. */
export const SLA_HOURS: Record<SupportTicketPriority, { firstResponse: number; resolution: number }> = {
  URGENT: { firstResponse: 1, resolution: 8 },
  HIGH: { firstResponse: 4, resolution: 24 },
  NORMAL: { firstResponse: 8, resolution: 72 },
  LOW: { firstResponse: 24, resolution: 120 },
};

export function slaTargets(priority: SupportTicketPriority, openedAt: Date) {
  const h = SLA_HOURS[priority];
  return { firstResponseDueAt: new Date(openedAt.getTime() + h.firstResponse * HOUR), resolutionDueAt: new Date(openedAt.getTime() + h.resolution * HOUR) };
}

export type SlaState = "met" | "due" | "breached" | "paused";

/** Where a ticket stands against its two targets (pure). Wall-clock; the resolution clock is frozen at slaPausedAt while waiting on the requester. */
export function slaState(
  t: { status: SupportTicketStatus; firstResponseDueAt: Date; resolutionDueAt: Date; firstRespondedAt: Date | null; resolvedAt: Date | null; slaPausedAt?: Date | null },
  now = new Date(),
): { firstResponse: SlaState; resolution: SlaState; breached: boolean } {
  const firstResponse: SlaState = t.firstRespondedAt ? (t.firstRespondedAt <= t.firstResponseDueAt ? "met" : "breached") : now > t.firstResponseDueAt ? "breached" : "due";
  const done = t.status === "RESOLVED" || t.status === "CLOSED";
  const resolution: SlaState = done && t.resolvedAt
    ? t.resolvedAt <= t.resolutionDueAt ? "met" : "breached"
    : t.slaPausedAt
      ? t.slaPausedAt > t.resolutionDueAt ? "breached" : "paused"
      : now > t.resolutionDueAt ? "breached" : "due";
  return { firstResponse, resolution, breached: firstResponse === "breached" || resolution === "breached" };
}

/**
 * CON-009 (follow-up), pure: the SLA pause fields for a status change.
 * Entering PENDING starts a pause; leaving it adds the paused time to the
 * resolution target. Anything else leaves them alone.
 */
export function slaPauseChange(
  t: { status: SupportTicketStatus; slaPausedAt: Date | null; slaPausedMs: number; resolutionDueAt: Date },
  to: SupportTicketStatus,
  now: Date,
): { slaPausedAt?: Date | null; slaPausedMs?: number; resolutionDueAt?: Date } {
  if (to === t.status) return {};
  if (to === "PENDING") return t.slaPausedAt ? {} : { slaPausedAt: now };
  if (!t.slaPausedAt) return {};
  const paused = Math.max(0, now.getTime() - t.slaPausedAt.getTime());
  return { slaPausedAt: null, slaPausedMs: t.slaPausedMs + paused, resolutionDueAt: new Date(t.resolutionDueAt.getTime() + paused) };
}

/** Tickets past a target. The resolution target doesn't count while paused. */
function breachedWhere(now: Date): Prisma.SupportTicketWhereInput {
  return { status: { in: ["OPEN", "PENDING", "ON_HOLD"] }, OR: [{ firstRespondedAt: null, firstResponseDueAt: { lt: now } }, { resolutionDueAt: { lt: now }, slaPausedAt: null }] };
}

/** Status changes staff may make. CLOSED is final; RESOLVED reopens on a new requester message. */
const ALLOWED: Record<SupportTicketStatus, readonly SupportTicketStatus[]> = {
  OPEN: ["PENDING", "ON_HOLD", "RESOLVED", "CLOSED"],
  PENDING: ["OPEN", "ON_HOLD", "RESOLVED", "CLOSED"],
  ON_HOLD: ["OPEN", "PENDING", "RESOLVED", "CLOSED"],
  RESOLVED: ["OPEN", "CLOSED"],
  CLOSED: [],
};

export function assertStatusChange(from: SupportTicketStatus, to: SupportTicketStatus) {
  if (from === to) return;
  if (!ALLOWED[from].includes(to)) throw new DomainError(409, "ticket_invalid_transition", from === "CLOSED" ? "This ticket is closed. Open a new one." : `A ${from.toLowerCase()} ticket can't move to ${to.toLowerCase()}.`);
}

function stamps(to: SupportTicketStatus, now: Date, t?: Parameters<typeof slaPauseChange>[0]): { status: SupportTicketStatus; resolvedAt?: Date | null; closedAt?: Date; slaPausedAt?: Date | null; slaPausedMs?: number; resolutionDueAt?: Date } {
  const pause = t ? slaPauseChange(t, to, now) : {};
  if (to === "RESOLVED") return { status: to, resolvedAt: now, ...pause };
  if (to === "CLOSED") return { status: to, closedAt: now, ...pause };
  if (to === "OPEN") return { status: to, resolvedAt: null, ...pause };
  return { status: to, ...pause };
}

const Body = z.string().trim().min(1).max(10_000);

/* ---------------------------------------------------------------- tenant side */

export const OpenTicketInput = z.object({
  subject: z.string().trim().min(3).max(200),
  body: Body,
  priority: z.enum(["LOW", "NORMAL", "HIGH"]).default("NORMAL"),
});

type TenantCaller = { tenantId: string; userId: string; isOwner: boolean };

/** In-app Help: the signed-in staff member opens a ticket for their workspace. */
export async function openTenantTicket(actor: TenantCaller, input: z.output<typeof OpenTicketInput>, now = new Date()) {
  const user = await prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, email: true, phone: true } });
  const name = user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email : null;
  const ticket = await prisma.supportTicket.create({
    data: {
      tenantId: actor.tenantId,
      channel: "IN_APP",
      priority: input.priority,
      subject: input.subject,
      requesterUserId: actor.userId,
      requesterName: name,
      requesterEmail: user?.email ?? null,
      requesterPhone: user?.phone ?? null,
      ...slaTargets(input.priority, now),
      lastMessageAt: now,
      messages: { create: { tenantId: actor.tenantId, authorType: "REQUESTER", authorId: actor.userId, authorName: name, body: input.body, channel: "IN_APP" } },
    },
    select: { id: true, number: true, status: true },
  });
  return ticket;
}

/** Owners see every ticket of the workspace; others see the ones they raised. */
function tenantWhere(actor: TenantCaller): Prisma.SupportTicketWhereInput {
  return actor.isOwner ? { tenantId: actor.tenantId } : { tenantId: actor.tenantId, requesterUserId: actor.userId };
}

export async function listTenantTickets(actor: TenantCaller) {
  const rows = await prisma.supportTicket.findMany({
    where: tenantWhere(actor),
    orderBy: [{ lastMessageAt: "desc" }],
    take: 100,
    select: { id: true, number: true, subject: true, status: true, priority: true, channel: true, requesterName: true, createdAt: true, lastMessageAt: true, csatScore: true },
  });
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), lastMessageAt: r.lastMessageAt.toISOString() }));
}

async function tenantTicket(actor: TenantCaller, id: string) {
  const t = await prisma.supportTicket.findFirst({ where: { id, ...tenantWhere(actor) } });
  if (!t) throw new DomainError(404, "not_found", "Ticket not found.");
  return t;
}

export async function tenantTicketDetail(actor: TenantCaller, id: string) {
  const t = await tenantTicket(actor, id);
  const messages = await prisma.supportTicketMessage.findMany({
    where: { ticketId: t.id, internal: false },
    orderBy: { createdAt: "asc" },
    select: { id: true, authorType: true, authorName: true, body: true, createdAt: true },
  });
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    createdAt: t.createdAt.toISOString(),
    csat: t.csatScore ? { score: t.csatScore, comment: t.csatComment } : null,
    canRate: (t.status === "RESOLVED" || t.status === "CLOSED") && !t.csatScore,
    canReply: t.status !== "CLOSED",
    // Staff are shown by first name only ("Support" when unknown).
    messages: messages.map((m) => ({ id: m.id, from: m.authorType === "REQUESTER" ? (m.authorName ?? "You") : m.authorType === "SYSTEM" ? "OpsTrack" : `${(m.authorName ?? "Support").split(" ")[0]} (OpsTrack support)`, mine: m.authorType === "REQUESTER", body: m.body, at: m.createdAt.toISOString() })),
  };
}

export async function tenantReply(actor: TenantCaller, id: string, body: string, now = new Date()) {
  const t = await tenantTicket(actor, id);
  if (t.status === "CLOSED") throw new DomainError(409, "ticket_closed", "This ticket is closed. Open a new one.");
  const user = await prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, email: true } });
  const name = user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email : null;
  await prisma.$transaction([
    prisma.supportTicketMessage.create({ data: { ticketId: t.id, tenantId: actor.tenantId, authorType: "REQUESTER", authorId: actor.userId, authorName: name, body, channel: "IN_APP" } }),
    // A requester's answer puts the ticket back in the staff queue.
    prisma.supportTicket.update({ where: { id: t.id }, data: { lastMessageAt: now, ...(t.status === "OPEN" ? {} : stamps("OPEN", now, t)) } }),
  ]);
  return { id: t.id, status: "OPEN" as const };
}

export const RateInput = z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() });

export async function rateTicket(actor: TenantCaller, id: string, input: z.output<typeof RateInput>, now = new Date()) {
  const t = await tenantTicket(actor, id);
  if (t.status !== "RESOLVED" && t.status !== "CLOSED") throw new DomainError(409, "ticket_not_resolved", "You can rate a ticket once it is resolved.");
  if (t.csatScore) throw new DomainError(409, "ticket_already_rated", "This ticket has already been rated.");
  await prisma.supportTicket.update({ where: { id: t.id }, data: { csatScore: input.score, csatComment: input.comment || null, csatAt: now } });
  return { id: t.id, score: input.score };
}

/* ---------------------------------------------------------------- console */

export const ConsoleTicketQuery = z.object({
  status: z.enum([...TICKET_STATUSES, "ACTIVE"]).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  channel: z.enum(["IN_APP", "EMAIL", "WHATSAPP", "CONSOLE"]).optional(),
  assignee: z.string().max(64).optional(),
  tenantId: z.string().max(64).optional(),
  breached: z.enum(["1", "true"]).optional(),
  q: z.string().trim().max(120).optional(),
  cursor: z.string().max(64).optional(),
});

/** ACTIVE = everything still needing staff or requester (not resolved or closed). */
export async function listConsoleTickets(input: z.output<typeof ConsoleTicketQuery>, viewerId: string, now = new Date()) {
  const take = 50;
  const q = input.q;
  const num = q && /^#?\d+$/.test(q) ? Number(q.replace("#", "")) : null;
  const where: Prisma.SupportTicketWhereInput = {
    ...(input.status === "ACTIVE" ? { status: { in: ["OPEN", "PENDING", "ON_HOLD"] } } : input.status ? { status: input.status } : {}),
    ...(input.priority ? { priority: input.priority } : {}),
    ...(input.channel ? { channel: input.channel } : {}),
    ...(input.assignee === "me" ? { assignedToId: viewerId } : input.assignee === "none" ? { assignedToId: null } : input.assignee ? { assignedToId: input.assignee } : {}),
    ...(input.tenantId ? { tenantId: input.tenantId } : {}),
    ...(input.breached
      ? breachedWhere(now)
      : {}),
    ...(q
      ? {
          AND: [
            {
              OR: [
                ...(num ? [{ number: num }] : []),
                { subject: { contains: q, mode: "insensitive" as const } },
                { requesterEmail: { contains: q, mode: "insensitive" as const } },
                { requesterName: { contains: q, mode: "insensitive" as const } },
                { tenant: { name: { contains: q, mode: "insensitive" as const } } },
              ],
            },
          ],
        }
      : {}),
  };
  const rows = await prisma.supportTicket.findMany({
    where,
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    include: { tenant: { select: { id: true, name: true, slug: true } } },
  });
  const more = rows.length > take;
  const page = more ? rows.slice(0, take) : rows;
  const staff = await staffNames(page.map((r) => r.assignedToId));
  const counts = await prisma.supportTicket.groupBy({ by: ["status"], _count: { _all: true } });
  const breachedOpen = await prisma.supportTicket.count({ where: breachedWhere(now) });
  return {
    tickets: page.map((t) => ({
      id: t.id,
      number: t.number,
      subject: t.subject,
      status: t.status,
      priority: t.priority,
      channel: t.channel,
      tenant: t.tenant,
      requester: t.requesterName ?? t.requesterEmail ?? t.requesterPhone ?? "Unknown",
      assignee: t.assignedToId ? { id: t.assignedToId, name: staff.get(t.assignedToId) ?? "Staff" } : null,
      sla: slaState(t, now),
      firstResponseDueAt: t.firstResponseDueAt.toISOString(),
      resolutionDueAt: t.resolutionDueAt.toISOString(),
      lastMessageAt: t.lastMessageAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
    })),
    counts: { ...Object.fromEntries(counts.map((c) => [c.status, c._count._all])), breached: breachedOpen },
    nextCursor: more ? page[page.length - 1]!.id : null,
  };
}

async function staffNames(ids: Array<string | null | undefined>) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, string>();
  const rows = await prisma.platformUser.findMany({ where: { id: { in: list } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return new Map(rows.map((u) => [u.id, `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email]));
}

export async function consoleTicketDetail(id: string, now = new Date()) {
  const t = await prisma.supportTicket.findUnique({ where: { id }, include: { tenant: { select: { id: true, name: true, slug: true, status: true } }, messages: { orderBy: { createdAt: "asc" } } } });
  if (!t) throw new DomainError(404, "not_found", "Ticket not found.");
  const staff = await staffNames([t.assignedToId]);
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    channel: t.channel,
    tenant: t.tenant,
    requester: { userId: t.requesterUserId, name: t.requesterName, email: t.requesterEmail, phone: t.requesterPhone },
    assignee: t.assignedToId ? { id: t.assignedToId, name: staff.get(t.assignedToId) ?? "Staff" } : null,
    sla: slaState(t, now),
    firstResponseDueAt: t.firstResponseDueAt.toISOString(),
    resolutionDueAt: t.resolutionDueAt.toISOString(),
    firstRespondedAt: t.firstRespondedAt?.toISOString() ?? null,
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    csat: t.csatScore ? { score: t.csatScore, comment: t.csatComment, at: t.csatAt?.toISOString() ?? null } : null,
    createdAt: t.createdAt.toISOString(),
    messages: t.messages.map((m) => ({
      id: m.id,
      authorType: m.authorType,
      authorName: m.authorName,
      body: m.body,
      internal: m.internal,
      channel: m.channel,
      deliveryStatus: m.deliveryStatus,
      deliveryError: m.deliveryError,
      at: m.createdAt.toISOString(),
    })),
  };
}

export const ConsoleCreateInput = z
  .object({
    tenantId: z.string().max(64).nullable().default(null),
    subject: z.string().trim().min(3).max(200),
    body: Body,
    priority: z.enum(TICKET_PRIORITIES).default("NORMAL"),
    requesterName: z.string().trim().max(120).optional(),
    requesterEmail: z.string().trim().email().max(200).optional(),
    requesterPhone: z.string().trim().max(32).optional(),
  })
  .refine((v) => v.requesterEmail || v.requesterPhone || v.tenantId, { message: "Give the workspace or a way to reach the person (e-mail or phone)." });

/** Staff log a ticket for a call or a walk-in. The first message is the requester's words as noted. */
export async function createConsoleTicket(actorId: string, input: z.output<typeof ConsoleCreateInput>, now = new Date()) {
  if (input.tenantId) {
    const exists = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
    if (!exists) throw new DomainError(404, "not_found", "Workspace not found.");
  }
  return prisma.supportTicket.create({
    data: {
      tenantId: input.tenantId,
      channel: "CONSOLE",
      priority: input.priority,
      subject: input.subject,
      requesterName: input.requesterName ?? null,
      requesterEmail: input.requesterEmail?.toLowerCase() ?? null,
      requesterPhone: input.requesterPhone ?? null,
      assignedToId: actorId,
      ...slaTargets(input.priority, now),
      lastMessageAt: now,
      messages: { create: { tenantId: input.tenantId, authorType: "REQUESTER", authorName: input.requesterName ?? null, body: input.body, channel: "CONSOLE" } },
    },
    select: { id: true, number: true },
  });
}

export const TicketUpdateInput = z
  .object({
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    /** PlatformUser id, or null to unassign. */
    assignedToId: z.string().max(64).nullable().optional(),
    /** Link an unmatched e-mail/WhatsApp ticket to a workspace. */
    tenantId: z.string().max(64).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change." });

export async function updateConsoleTicket(id: string, input: z.output<typeof TicketUpdateInput>, now = new Date()) {
  const t = await prisma.supportTicket.findUnique({ where: { id } });
  if (!t) throw new DomainError(404, "not_found", "Ticket not found.");
  const data: Prisma.SupportTicketUncheckedUpdateInput = {};
  if (input.status && input.status !== t.status) {
    assertStatusChange(t.status, input.status);
    Object.assign(data, stamps(input.status, now, t));
  }
  if (input.priority && input.priority !== t.priority) {
    // Recompute from the opening time, keeping the time already paused (and the pause running now, which is added when it ends).
    const targets = slaTargets(input.priority, t.createdAt);
    const pausedMs = typeof data.slaPausedMs === "number" ? data.slaPausedMs : t.slaPausedMs;
    Object.assign(data, { priority: input.priority, firstResponseDueAt: targets.firstResponseDueAt, resolutionDueAt: new Date(targets.resolutionDueAt.getTime() + pausedMs) });
  }
  if (input.assignedToId !== undefined) {
    if (input.assignedToId) {
      const staff = await prisma.platformUser.findUnique({ where: { id: input.assignedToId }, select: { id: true } });
      if (!staff) throw new DomainError(404, "not_found", "Staff member not found.");
    }
    data.assignedToId = input.assignedToId;
  }
  if (input.tenantId && input.tenantId !== t.tenantId) {
    if (t.tenantId) throw new DomainError(409, "ticket_tenant_set", "This ticket already belongs to a workspace.");
    const exists = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
    if (!exists) throw new DomainError(404, "not_found", "Workspace not found.");
    data.tenantId = input.tenantId;
  }
  const after = await prisma.$transaction(async (tx) => {
    const row = await tx.supportTicket.update({ where: { id }, data });
    if (data.tenantId) await tx.supportTicketMessage.updateMany({ where: { ticketId: id, tenantId: null }, data: { tenantId: input.tenantId } });
    return row;
  });
  return { before: { status: t.status, priority: t.priority, assignedToId: t.assignedToId, tenantId: t.tenantId }, after: { status: after.status, priority: after.priority, assignedToId: after.assignedToId, tenantId: after.tenantId } };
}

export const StaffReplyInput = z
  .object({
    body: z.string().trim().max(10_000).optional(),
    macroId: z.string().max(64).optional(),
    internal: z.boolean().default(false),
    /** Move the ticket after replying (default: a public reply waits on the requester). */
    setStatus: z.enum(TICKET_STATUSES).optional(),
  })
  .refine((v) => v.body || v.macroId, { message: "Write a reply or pick a macro." });

/** Staff answer (or note). Public replies are delivered to the requester on the ticket's channel. */
export async function staffReply(id: string, actor: { userId: string }, input: z.output<typeof StaffReplyInput>, now = new Date()) {
  const t = await prisma.supportTicket.findUnique({ where: { id }, include: { tenant: { select: { slug: true, name: true, activeModules: true } } } });
  if (!t) throw new DomainError(404, "not_found", "Ticket not found.");
  if (t.status === "CLOSED") throw new DomainError(409, "ticket_closed", "This ticket is closed.");
  let body = input.body ?? "";
  let setStatus = input.setStatus;
  if (input.macroId) {
    const macro = await prisma.supportMacro.findUnique({ where: { id: input.macroId } });
    if (!macro || !macro.active) throw new DomainError(404, "not_found", "Macro not found.");
    body = body ? `${body}\n\n${macro.body}` : macro.body;
    setStatus ??= macro.setStatus ?? undefined;
  }
  body = fillVariables(body, { name: t.requesterName, number: t.number, workspace: t.tenant?.name ?? null });
  if (!input.internal) setStatus ??= t.status === "OPEN" ? "PENDING" : undefined;
  if (setStatus) assertStatusChange(t.status, setStatus);

  const staff = await prisma.platformUser.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, email: true } });
  const authorName = staff ? `${staff.firstName ?? ""} ${staff.lastName ?? ""}`.trim() || staff.email : null;
  const message = await prisma.$transaction(async (tx) => {
    const m = await tx.supportTicketMessage.create({
      data: { ticketId: t.id, tenantId: t.tenantId, authorType: "STAFF", authorId: actor.userId, authorName, body, internal: input.internal, channel: input.internal ? "CONSOLE" : t.channel },
    });
    await tx.supportTicket.update({
      where: { id: t.id },
      data: {
        lastMessageAt: now,
        ...(!input.internal && !t.firstRespondedAt ? { firstRespondedAt: now } : {}),
        ...(!t.assignedToId ? { assignedToId: actor.userId } : {}),
        ...(setStatus && setStatus !== t.status ? stamps(setStatus, now, t) : {}),
      },
    });
    return m;
  });

  let delivery: { status: string; error?: string } | null = null;
  if (!input.internal) {
    delivery = await deliverToRequester(t, body);
    await prisma.supportTicketMessage.update({ where: { id: message.id }, data: { deliveryStatus: delivery.status, deliveryError: delivery.error ?? null } });
  }
  return { messageId: message.id, tenantId: t.tenantId, status: setStatus ?? t.status, delivery };
}

/** {{name}}, {{number}} and {{workspace}} in replies and macros. */
export function fillVariables(text: string, v: { name: string | null; number: number; workspace: string | null }) {
  return text
    .replace(/\{\{\s*name\s*\}\}/g, v.name?.split(" ")[0] || "there")
    .replace(/\{\{\s*number\s*\}\}/g, `#${v.number}`)
    .replace(/\{\{\s*workspace\s*\}\}/g, v.workspace ?? "your workspace");
}

type DeliverTicket = {
  id: string;
  number: number;
  subject: string;
  channel: SupportChannel;
  tenantId: string | null;
  requesterUserId: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
  requesterPhone: string | null;
  tenant: { slug: string; name: string; activeModules: string[] } | null;
};

async function deliverToRequester(t: DeliverTicket, body: string): Promise<{ status: string; error?: string }> {
  const title = `Re: [#${t.number}] ${t.subject}`;
  const helpUrl = t.tenant ? urls.tenant(t.tenant.slug, "/admin/workspace/help") : null;
  try {
    if (t.channel === "WHATSAPP") {
      const to = toWhatsAppNumber(t.requesterPhone);
      const adapter = whatsappAdapter();
      if (!to) return { status: "SKIPPED", error: "No WhatsApp number on the ticket." };
      if (!adapter) return { status: "SKIPPED", error: "WhatsApp is not set up on this server." };
      if (!(await isFeatureEnabled(null, "whatsapp"))) return { status: "SKIPPED", error: "WhatsApp sending is switched off in the console." };
      await adapter.sendText(to, `OpsTrack support #${t.number}\n\n${body}`);
      return { status: "SENT" };
    }
    if (t.channel === "IN_APP" && t.tenantId && t.requesterUserId) {
      await runWithContext({ mode: "tenant-admin", tenantId: t.tenantId }, () =>
        notifyInApp({ tenantId: t.tenantId!, module: t.tenant?.activeModules.includes("FLEET") ? "FLEET" : "STATION", title: `Support replied on #${t.number}`, body: body.slice(0, 500), userIds: [t.requesterUserId!] }),
      );
    }
    if (t.requesterEmail) {
      await sendEmail({
        to: t.requesterEmail,
        subject: title,
        html: notificationEmail({ name: t.requesterName, title, body, moduleLabel: "Support", action: helpUrl && t.channel === "IN_APP" ? { label: "Open the ticket", url: helpUrl } : null }),
      });
      return { status: "SENT" };
    }
    return t.channel === "IN_APP" && t.requesterUserId ? { status: "SENT" } : { status: "SKIPPED", error: "No e-mail address on the ticket." };
  } catch (err) {
    logger.error({ err, ticketId: t.id }, "support_reply_delivery_failed");
    const msg = err instanceof WhatsAppSendError || err instanceof Error ? err.message : "Delivery failed";
    return { status: "FAILED", error: msg.slice(0, 300) };
  }
}

/* ---------------------------------------------------------------- macros */

export const MacroInput = z.object({
  name: z.string().trim().min(2).max(80),
  body: z.string().trim().min(1).max(5_000),
  setStatus: z.enum(TICKET_STATUSES).nullable().optional(),
  active: z.boolean().optional(),
});

export async function listMacros(includeInactive = false) {
  return prisma.supportMacro.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, body: true, setStatus: true, active: true, updatedAt: true } });
}

export async function createMacro(actorId: string, input: z.output<typeof MacroInput>) {
  const clash = await prisma.supportMacro.findUnique({ where: { name: input.name }, select: { id: true } });
  if (clash) throw new DomainError(409, "macro_name_taken", "A macro with this name already exists.");
  return prisma.supportMacro.create({ data: { name: input.name, body: input.body, setStatus: input.setStatus ?? null, active: input.active ?? true, createdById: actorId } });
}

export async function updateMacro(id: string, input: Partial<z.output<typeof MacroInput>>) {
  const m = await prisma.supportMacro.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!m) throw new DomainError(404, "not_found", "Macro not found.");
  if (input.name && input.name !== m.name) {
    const clash = await prisma.supportMacro.findUnique({ where: { name: input.name }, select: { id: true } });
    if (clash) throw new DomainError(409, "macro_name_taken", "A macro with this name already exists.");
  }
  return prisma.supportMacro.update({ where: { id }, data: { name: input.name, body: input.body, setStatus: input.setStatus, active: input.active } });
}

/* ---------------------------------------------------------------- inbound */

export type InboundMessage = {
  channel: "EMAIL" | "WHATSAPP";
  /** E-mail address or phone number. */
  from: string;
  name?: string | null;
  subject?: string | null;
  body: string;
  /** Provider message id (dedupe). */
  externalId: string;
  /** Ticket number found in the subject ("[#123]"), when the sender replied to us. */
  ticketNumber?: number | null;
};

const REOPEN_WITHIN_DAYS = 14;

export function threadKey(channel: "EMAIL" | "WHATSAPP", from: string): string | null {
  if (channel === "EMAIL") {
    const m = from.trim().toLowerCase().match(/<?([^<>\s]+@[^<>\s]+)>?$/);
    return m ? m[1]! : null;
  }
  return toWhatsAppNumber(from);
}

/** "[#123]" in a subject line. */
export function ticketNumberFromSubject(subject: string | null | undefined): number | null {
  const m = subject?.match(/\[#(\d{1,9})\]/);
  return m ? Number(m[1]) : null;
}

/**
 * An inbound e-mail or WhatsApp message: threaded onto the sender's open (or
 * recently resolved) ticket, otherwise a new ticket. The sender is matched to
 * a workspace when exactly one workspace has a staff member with that e-mail
 * address or phone number. Platform context. Idempotent on externalId.
 */
export async function ingestInbound(msg: InboundMessage, now = new Date()) {
  const key = threadKey(msg.channel, msg.from);
  if (!key) throw new DomainError(400, "validation_error", "The sender address is not usable.");
  const body = msg.body.trim().slice(0, 10_000);
  if (!body) return { outcome: "ignored_empty" as const };
  const dup = await prisma.supportTicketMessage.findUnique({ where: { externalId: msg.externalId }, select: { ticketId: true } });
  if (dup) return { outcome: "duplicate" as const, ticketId: dup.ticketId };

  const cutoff = new Date(now.getTime() - REOPEN_WITHIN_DAYS * 86_400_000);
  const byNumber = msg.ticketNumber
    ? await prisma.supportTicket.findFirst({ where: { number: msg.ticketNumber, status: { not: "CLOSED" }, OR: [{ externalThreadKey: key }, { requesterEmail: key }, { requesterPhone: msg.from }] } })
    : null;
  const existing =
    byNumber ??
    (await prisma.supportTicket.findFirst({
      where: { channel: msg.channel, externalThreadKey: key, OR: [{ status: { in: ["OPEN", "PENDING", "ON_HOLD"] } }, { status: "RESOLVED", resolvedAt: { gte: cutoff } }] },
      orderBy: { lastMessageAt: "desc" },
    }));

  if (existing) {
    await prisma.$transaction([
      prisma.supportTicketMessage.create({ data: { ticketId: existing.id, tenantId: existing.tenantId, authorType: "REQUESTER", authorName: msg.name ?? existing.requesterName, body, channel: msg.channel, externalId: msg.externalId } }),
      prisma.supportTicket.update({ where: { id: existing.id }, data: { lastMessageAt: now, ...(existing.status === "OPEN" ? {} : stamps("OPEN", now, existing)) } }),
    ]);
    return { outcome: "appended" as const, ticketId: existing.id };
  }

  const match = await matchRequester(msg.channel, key);
  const subject = (msg.subject?.replace(/^\s*((re|fwd?|aw)\s*:\s*)+/i, "").trim() || body.split("\n")[0]!.slice(0, 120) || "WhatsApp message").slice(0, 200);
  const ticket = await prisma.supportTicket.create({
    data: {
      tenantId: match?.tenantId ?? null,
      channel: msg.channel,
      priority: "NORMAL",
      subject,
      requesterUserId: match?.userId ?? null,
      requesterName: msg.name?.trim() || match?.name || null,
      requesterEmail: msg.channel === "EMAIL" ? key : (match?.email ?? null),
      requesterPhone: msg.channel === "WHATSAPP" ? msg.from : null,
      externalThreadKey: key,
      ...slaTargets("NORMAL", now),
      lastMessageAt: now,
      messages: { create: { tenantId: match?.tenantId ?? null, authorType: "REQUESTER", authorName: msg.name ?? null, body, channel: msg.channel, externalId: msg.externalId } },
    },
    select: { id: true, number: true },
  });
  return { outcome: "created" as const, ticketId: ticket.id, number: ticket.number };
}

async function matchRequester(channel: "EMAIL" | "WHATSAPP", key: string) {
  const users = await prisma.tenantUser.findMany({
    where: channel === "EMAIL" ? { email: { equals: key, mode: "insensitive" }, status: "ACTIVE" } : { phone: { not: null }, status: "ACTIVE", OR: phoneVariants(key).map((p) => ({ phone: p })) },
    select: { id: true, tenantId: true, firstName: true, lastName: true, email: true },
    take: 5,
  });
  const tenants = new Set(users.map((u) => u.tenantId));
  if (tenants.size !== 1) return null;
  const u = users.length === 1 ? users[0]! : null;
  return { tenantId: users[0]!.tenantId, userId: u?.id ?? null, name: u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || null : null, email: u?.email ?? null };
}

/** 2348031234567 → the spellings people store: +234…, 234…, 0803…. */
function phoneVariants(digits: string): string[] {
  const out = new Set([digits, `+${digits}`]);
  if (digits.startsWith("234")) out.add(`0${digits.slice(3)}`);
  return [...out];
}

/* ---------------------------------------------------------------- inbound e-mail webhook */

/**
 * The mail gateway posts each inbound support e-mail as JSON with the shared
 * token SUPPORT_INBOUND_TOKEN (16+ characters) in `x-webhook-token`. Fails
 * closed when the token is not configured.
 */
export function verifySupportInboundToken(given: string | null, expected: string | undefined = process.env.SUPPORT_INBOUND_TOKEN): boolean {
  if (!expected || expected.length < 16 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const InboundEmailInput = z.object({
  from: z.string().trim().min(3).max(320),
  name: z.string().trim().max(200).nullable().optional(),
  subject: z.string().trim().max(500).nullable().optional(),
  /** Plain-text body (the gateway strips HTML and quoted history where it can). */
  text: z.string().max(100_000),
  messageId: z.string().trim().min(1).max(500),
});

export async function ingestInboundEmail(request: Request, input: z.output<typeof InboundEmailInput>) {
  if (!process.env.SUPPORT_INBOUND_TOKEN) throw new DomainError(503, "support_inbound_not_configured", "Inbound support e-mail is not configured.");
  if (!verifySupportInboundToken(request.headers.get("x-webhook-token"))) throw new DomainError(401, "unauthorized", "Bad webhook token.");
  return runWithContext({ mode: "platform", tenantId: null }, () =>
    ingestInbound({ channel: "EMAIL", from: input.from, name: input.name ?? null, subject: input.subject ?? null, body: input.text, externalId: `email:${input.messageId}`, ticketNumber: ticketNumberFromSubject(input.subject) }),
  );
}
