import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, hasPermission, type TenantActor } from "@/lib/auth/permissions";
import type { CollectionNoteKind, CollectionPromiseStatus } from "@/lib/generated/prisma/client";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, parseBusinessDate, businessDateOf, businessDayWindow, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";

/**
 * FIN-003 (W6): the collections log. Staff note calls, visits and other
 * contact about a client's debt, and record promises to pay (how much, by
 * when). A client has at most one open promise: a new one replaces the old
 * (CANCELLED). The daily job (`reviewPromises`) closes open promises:
 *
 *   KEPT    the client has paid at least the promised amount since the
 *           promise was made (counted up to the end of the promised day)
 *   BROKEN  the promised day has passed without that
 *
 * Staff can also close a promise by hand (kept, broken or withdrawn).
 * Worker-safe (no next/*).
 */
export const NOTE_KINDS = ["NOTE", "CALL", "VISIT", "PROMISE"] as const satisfies readonly CollectionNoteKind[];
/** A promise further out than this is a payment plan, not a promise. */
export const PROMISE_MAX_DAYS = 90;
/** Money in that counts towards a promise: anything that pays down debt or adds credit. */
const PAYMENT_TYPES = ["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT"] as const;

const r2 = (n: number) => Math.round(n * 100) / 100;

const SELECT = {
  id: true, clientId: true, invoiceId: true, kind: true, body: true, promisedAmount: true, promisedFor: true, promiseStatus: true,
  paidSincePromise: true, promiseClosedAt: true, promiseClosedById: true, createdById: true, createdAt: true,
  invoice: { select: { invoiceNumber: true } },
} as const;

type Row = { id: string; clientId: string; invoiceId: string | null; kind: CollectionNoteKind; body: string; promisedAmount: unknown; promisedFor: Date | null; promiseStatus: CollectionPromiseStatus | null; paidSincePromise: unknown; promiseClosedAt: Date | null; promiseClosedById: string | null; createdById: string | null; createdAt: Date; invoice: { invoiceNumber: string } | null };

export type CollectionNoteView = {
  id: string; clientId: string; invoiceId: string | null; invoiceNumber: string | null; kind: CollectionNoteKind; body: string;
  promisedAmount: number | null; promisedFor: string | null; promiseStatus: CollectionPromiseStatus | null; paidSincePromise: number | null;
  promiseClosedAt: string | null; closedBy: string | null; createdAt: string; by: string;
};

async function names(tenantId: string, ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map<string, string>();
  const people = await prisma.tenantUser.findMany({ where: { tenantId, id: { in: want } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return new Map(people.map((p) => [p.id, [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email]));
}

function view(r: Row, who: Map<string, string>): CollectionNoteView {
  return {
    id: r.id, clientId: r.clientId, invoiceId: r.invoiceId, invoiceNumber: r.invoice?.invoiceNumber ?? null, kind: r.kind, body: r.body,
    promisedAmount: r.promisedAmount == null ? null : Number(r.promisedAmount), promisedFor: r.promisedFor ? fromDbDate(r.promisedFor) : null,
    promiseStatus: r.promiseStatus, paidSincePromise: r.paidSincePromise == null ? null : Number(r.paidSincePromise),
    promiseClosedAt: r.promiseClosedAt?.toISOString() ?? null,
    closedBy: r.promiseClosedAt ? (r.promiseClosedById ? who.get(r.promiseClosedById) ?? "Former user" : "Checked automatically") : null,
    createdAt: r.createdAt.toISOString(), by: r.createdById ? who.get(r.createdById) ?? "Former user" : "System",
  };
}

/** The latest notes for each of these clients (for the worklist), newest first. */
export async function notesForClients(tenantId: string, clientIds: string[], perClient = 3) {
  if (!clientIds.length) return new Map<string, CollectionNoteView[]>();
  const rows = await prisma.collectionNote.findMany({
    where: { tenantId, clientId: { in: clientIds } },
    orderBy: { createdAt: "desc" },
    take: Math.min(clientIds.length * 20, 4_000),
    select: SELECT,
  });
  const who = await names(tenantId, rows.flatMap((r) => [r.createdById, r.promiseClosedById]));
  const out = new Map<string, CollectionNoteView[]>();
  for (const r of rows) {
    const list = out.get(r.clientId) ?? [];
    // Always keep the open promise, even when it is older than the last few notes.
    if (list.length < perClient || (r.promiseStatus === "OPEN" && !list.some((n) => n.promiseStatus === "OPEN"))) list.push(view(r, who));
    out.set(r.clientId, list);
  }
  return out;
}

/** One client's log, newest first. */
export async function notesForClient(actor: TenantActor, clientId: string, limit = 50) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_READ.key)) throw new DomainError(403, "forbidden", "You need client access to see the collections log.");
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId: actor.tenantId }, select: { id: true } });
  if (!client) throw new DomainError(404, "not_found", "Client not found.");
  const rows = await prisma.collectionNote.findMany({ where: { tenantId: actor.tenantId, clientId }, orderBy: { createdAt: "desc" }, take: Math.min(limit, 200), select: SELECT });
  const who = await names(actor.tenantId, rows.flatMap((r) => [r.createdById, r.promiseClosedById]));
  return rows.map((r) => view(r, who));
}

export type AddNoteInput = {
  clientId: string;
  invoiceId?: string | null;
  kind: CollectionNoteKind;
  body: string;
  promisedAmount?: number | null;
  promisedFor?: string | null;
};

export async function addCollectionNote(actor: TenantActor, input: AddNoteInput, now = new Date()) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) throw new DomainError(403, "forbidden", "You need client rights to add to the collections log.");
  const tenantId = actor.tenantId;
  const body = input.body.trim();
  if (body.length < 3) throw new DomainError(400, "validation_error", "Say what was discussed (at least 3 characters).");
  const client = await prisma.client.findFirst({ where: { id: input.clientId, tenantId }, select: { id: true } });
  if (!client) throw new DomainError(404, "not_found", "Client not found.");
  if (input.invoiceId) {
    const inv = await prisma.clientInvoice.findFirst({ where: { id: input.invoiceId, tenantId, clientId: client.id }, select: { id: true } });
    if (!inv) throw new DomainError(404, "not_found", "Invoice not found for this client.");
  }

  let promise: { promisedAmount: number; promisedFor: Date } | null = null;
  if (input.kind === "PROMISE") {
    const amount = r2(Number(input.promisedAmount ?? 0));
    if (!(amount > 0)) throw new DomainError(400, "validation_error", "Enter the amount the client promised to pay.");
    if (!input.promisedFor) throw new DomainError(400, "validation_error", "Enter the date the client promised to pay by.");
    const day = parseBusinessDate(input.promisedFor);
    if (!day) throw new DomainError(400, "validation_error", "The promised date is a day, YYYY-MM-DD.");
    const policy = await getTenantPolicy(tenantId, now);
    const today = businessDateOf(now, policy.timezone);
    if (day < today) throw new DomainError(400, "promise_date_invalid", "The promised date can't be in the past.");
    if (day > addDays(today, PROMISE_MAX_DAYS)) throw new DomainError(400, "promise_date_invalid", `A promise is for the next ${PROMISE_MAX_DAYS} days at most. Agree a payment plan instead.`);
    promise = { promisedAmount: amount, promisedFor: toDbDate(day) };
  }

  const created = await prisma.$transaction(async (tx) => {
    let replaced = 0;
    if (promise) {
      // One open promise per client: the new one replaces any earlier one.
      const res = await tx.collectionNote.updateMany({
        where: { tenantId, clientId: client.id, promiseStatus: "OPEN" },
        data: { promiseStatus: "CANCELLED", promiseClosedAt: now, promiseClosedById: actor.userId },
      });
      replaced = res.count;
    }
    const note = await tx.collectionNote.create({
      data: {
        tenantId, clientId: client.id, invoiceId: input.invoiceId ?? null, kind: input.kind, body: body.slice(0, 2_000), createdById: actor.userId,
        ...(promise ? { promisedAmount: promise.promisedAmount, promisedFor: promise.promisedFor, promiseStatus: "OPEN" as const } : {}),
      },
      select: SELECT,
    });
    return { note, replaced };
  });
  const who = await names(tenantId, [actor.userId]);
  return { note: view(created.note, who), replacedPromises: created.replaced };
}

/** What the client paid from `since` up to `until`. */
async function paidBetween(tenantId: string, clientId: string, since: Date, until: Date) {
  const agg = await prisma.clientWalletLedger.aggregate({
    where: { tenantId, clientId, type: { in: [...PAYMENT_TYPES] }, createdAt: { gte: since, lt: until } },
    _sum: { amount: true },
  });
  return r2(Number(agg._sum.amount ?? 0));
}

/** Close a promise by hand: the client paid (KEPT), didn't (BROKEN), or it no longer applies (CANCELLED). */
export async function closePromise(actor: TenantActor, noteId: string, status: Exclude<CollectionPromiseStatus, "OPEN">, now = new Date()) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) throw new DomainError(403, "forbidden", "You need client rights to close a promise.");
  const note = await prisma.collectionNote.findFirst({ where: { id: noteId, tenantId: actor.tenantId }, select: { id: true, clientId: true, promiseStatus: true, createdAt: true } });
  if (!note || note.promiseStatus === null) throw new DomainError(404, "not_found", "Promise not found.");
  if (note.promiseStatus !== "OPEN") throw new DomainError(409, "promise_closed", "This promise is already closed.");
  const paid = await paidBetween(actor.tenantId, note.clientId, note.createdAt, now);
  const res = await prisma.collectionNote.updateMany({
    where: { id: note.id, tenantId: actor.tenantId, promiseStatus: "OPEN" },
    data: { promiseStatus: status, paidSincePromise: paid, promiseClosedAt: now, promiseClosedById: actor.userId },
  });
  if (!res.count) throw new DomainError(409, "promise_closed", "This promise was closed while you were looking. Refresh.");
  return { id: note.id, status, paidSincePromise: paid };
}

/** Decide one open promise as of `now`. Pure. */
export function promiseOutcome(p: { promisedAmount: number; promisedFor: BusinessDate; paid: number }, today: BusinessDate): "KEPT" | "BROKEN" | null {
  if (p.paid + 0.005 >= p.promisedAmount) return "KEPT";
  return today > p.promisedFor ? "BROKEN" : null;
}

/**
 * Daily job: close the open promises that are kept, or broken (date passed).
 * Each update checks the promise is still open first, so runs can overlap.
 */
export async function reviewPromises(now = new Date()) {
  const open = await prisma.collectionNote.findMany({
    where: { promiseStatus: "OPEN", promisedFor: { not: null } },
    select: { id: true, tenantId: true, clientId: true, promisedAmount: true, promisedFor: true, createdAt: true },
    orderBy: { promisedFor: "asc" },
    take: 5_000,
  });
  const tz = new Map<string, string>();
  let kept = 0;
  let broken = 0;
  for (const p of open) {
    if (!tz.has(p.tenantId)) tz.set(p.tenantId, (await getTenantPolicy(p.tenantId, now)).timezone);
    const zone = tz.get(p.tenantId)!;
    const today = businessDateOf(now, zone);
    const day = fromDbDate(p.promisedFor!);
    const until = new Date(Math.min(now.getTime(), businessDayWindow(day, zone).end.getTime()));
    const paid = await paidBetween(p.tenantId, p.clientId, p.createdAt, until);
    const outcome = promiseOutcome({ promisedAmount: Number(p.promisedAmount ?? 0), promisedFor: day, paid }, today);
    if (!outcome) continue;
    const res = await prisma.collectionNote.updateMany({
      where: { id: p.id, tenantId: p.tenantId, promiseStatus: "OPEN" },
      data: { promiseStatus: outcome, paidSincePromise: paid, promiseClosedAt: now, promiseClosedById: null },
    });
    if (!res.count) continue;
    if (outcome === "KEPT") kept++;
    else broken++;
  }
  return { promisesChecked: open.length, promisesKept: kept, promisesBroken: broken };
}
