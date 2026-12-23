import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { Prisma } from "@/lib/generated/prisma/client";
import { BROADCAST_CHANNELS, BROADCAST_CHANNEL_LABELS, type BroadcastChannel } from "@/lib/shared/broadcast";

/**
 * CON-006: the per-recipient message log of a broadcast (who got what, on
 * which channel, and why not), and the CSV of failures and skips. Platform
 * context. People are looked up by TenantUser id (CommsMessage has no foreign
 * key to the user), so the lookup is one query per page or batch.
 */

export const MESSAGE_LOG_STATUSES = ["PENDING", "SENDING", "SENT", "DELIVERED", "READ", "FAILED", "SKIPPED", "CANCELLED"] as const;

export const MessageLogQuery = z.object({
  status: z.enum(MESSAGE_LOG_STATUSES).optional(),
  /** "problems" = FAILED or SKIPPED. */
  only: z.enum(["problems"]).optional(),
  channel: z.enum(BROADCAST_CHANNELS).optional(),
  /** E-mail or name of the person, or workspace name or address. */
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type MessageLogQuery = z.infer<typeof MessageLogQuery>;

async function campaignExists(id: string) {
  const c = await prisma.commsCampaign.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  return c;
}

/** Narrow by person or workspace first: the ids are then a filter on the messages. */
async function searchFilter(q: string | undefined): Promise<Prisma.CommsMessageWhereInput> {
  if (!q) return {};
  const [users, tenants] = await Promise.all([
    prisma.tenantUser.findMany({
      where: { OR: [{ email: { contains: q, mode: "insensitive" } }, { firstName: { contains: q, mode: "insensitive" } }, { lastName: { contains: q, mode: "insensitive" } }] },
      select: { id: true },
      take: 500,
    }),
    prisma.tenant.findMany({ where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { slug: { contains: q.toLowerCase() } }] }, select: { id: true }, take: 200 }),
  ]);
  return { OR: [{ userId: { in: users.map((u) => u.id) } }, { tenantId: { in: tenants.map((t) => t.id) } }] };
}

function whereFor(campaignId: string, q: Omit<MessageLogQuery, "cursor" | "limit">, search: Prisma.CommsMessageWhereInput): Prisma.CommsMessageWhereInput {
  return {
    campaignId,
    ...(q.status ? { status: q.status } : q.only === "problems" ? { status: { in: ["FAILED", "SKIPPED"] } } : {}),
    ...(q.channel ? { channel: q.channel } : {}),
    ...search,
  };
}

const ROW_SELECT = {
  id: true,
  tenantId: true,
  userId: true,
  channel: true,
  status: true,
  locale: true,
  attempts: true,
  error: true,
  sentAt: true,
  deliveredAt: true,
  readAt: true,
  nextAttemptAt: true,
  updatedAt: true,
} satisfies Prisma.CommsMessageSelect;

type Row = Prisma.CommsMessageGetPayload<{ select: typeof ROW_SELECT }>;

async function withPeople(rows: Row[]) {
  const userIds = [...new Set(rows.map((r) => r.userId))];
  const tenantIds = [...new Set(rows.map((r) => r.tenantId))];
  const [users, tenants] = await Promise.all([
    userIds.length ? prisma.tenantUser.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, firstName: true, lastName: true, phone: true } }) : [],
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true } }) : [],
  ]);
  const u = new Map(users.map((x) => [x.id, x]));
  const t = new Map(tenants.map((x) => [x.id, x]));
  return rows.map((r) => {
    const person = u.get(r.userId);
    const ws = t.get(r.tenantId);
    return {
      ...r,
      person: person ? { name: `${person.firstName ?? ""} ${person.lastName ?? ""}`.trim() || person.email, email: person.email, phone: person.phone } : null,
      workspace: ws ? { id: ws.id, name: ws.name, slug: ws.slug } : null,
    };
  });
}

export type MessageLogRow = Awaited<ReturnType<typeof withPeople>>[number];

/** One page of a broadcast's messages, newest change first (cursor = last row id). */
export async function listCampaignMessages(campaignId: string, q: MessageLogQuery) {
  await campaignExists(campaignId);
  const where = whereFor(campaignId, q, await searchFilter(q.q));
  const rows = await prisma.commsMessage.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    select: ROW_SELECT,
  });
  const more = rows.length > q.limit;
  const page = more ? rows.slice(0, q.limit) : rows;
  return { items: await withPeople(page), nextCursor: more ? page[page.length - 1].id : null };
}

export const MESSAGE_LOG_CSV_HEADER = ["Workspace", "Workspace address", "Person", "E-mail", "Phone", "Channel", "Status", "Reason", "Attempts", "Sent at", "Delivered at", "Read at", "Last change"] as const;

/**
 * The CSV rows (by default only FAILED and SKIPPED, so support can follow up),
 * pulled in batches of 500 so memory stays flat.
 */
export async function* campaignMessagesCsvRows(campaignId: string, q: Omit<MessageLogQuery, "cursor" | "limit">): AsyncGenerator<readonly unknown[]> {
  const where = whereFor(campaignId, q, await searchFilter(q.q));
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.commsMessage.findMany({ where, orderBy: { id: "asc" }, take: 500, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), select: ROW_SELECT });
    if (!rows.length) return;
    for (const r of await withPeople(rows)) {
      yield [
        r.workspace?.name ?? r.tenantId,
        r.workspace?.slug ?? "",
        r.person?.name ?? r.userId,
        r.person?.email ?? "",
        r.person?.phone ?? "",
        BROADCAST_CHANNEL_LABELS[r.channel as BroadcastChannel] ?? r.channel,
        r.status,
        r.error ?? "",
        r.attempts,
        r.sentAt,
        r.deliveredAt,
        r.readAt,
        r.updatedAt,
      ];
    }
    if (rows.length < 500) return;
    cursor = rows[rows.length - 1].id;
  }
}

export async function campaignForExport(campaignId: string) {
  return campaignExists(campaignId);
}
