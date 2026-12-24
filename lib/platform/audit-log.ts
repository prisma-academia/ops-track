import { z } from "zod";
import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { tenantNamesById } from "@/lib/db/repositories/activity-log-tenants";

/**
 * CON-012: the console's platform audit log. Rows are immutable in the
 * database (trigger `audit_immutable`), so this module only reads.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/, "Use a date like 2026-12-01.");

export const AuditFilter = z.object({
  /** An actor id, or an e-mail address (staff or tenant user). */
  actor: z.string().trim().max(200).optional(),
  actorType: z.enum(["PLATFORM_USER", "TENANT_USER", "CLIENT", "SYSTEM"]).optional(),
  /** A tenant id, or "PLATFORM" for console-only rows. */
  tenantId: z.string().trim().max(100).optional(),
  /** Matches the start of the action, e.g. "auth." or "billing.credit". */
  action: z.string().trim().max(100).optional(),
  from: day.optional(),
  /** A plain date includes the whole day (UTC). */
  to: day.optional(),
});
export type AuditFilter = z.infer<typeof AuditFilter>;

export const AuditListQuery = AuditFilter.extend({
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const endOf = (d: string) => (d.length === 10 ? new Date(`${d}T23:59:59.999Z`) : new Date(d));
const startOf = (d: string) => (d.length === 10 ? new Date(`${d}T00:00:00.000Z`) : new Date(d));

/** Actor e-mails become the ids of every matching staff, tenant user or client. */
async function actorIds(actor: string): Promise<string[]> {
  if (!actor.includes("@")) return [actor];
  const email = actor.toLowerCase();
  const [staff, users, clients] = await Promise.all([
    prisma.platformUser.findMany({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } }),
    prisma.tenantUser.findMany({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } }),
    prisma.client.findMany({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } }),
  ]);
  return [...staff, ...users, ...clients].map((r) => r.id);
}

export async function auditWhere(f: AuditFilter): Promise<Prisma.ActivityLogWhereInput> {
  const and: Prisma.ActivityLogWhereInput[] = [];
  if (f.actor) and.push({ actorId: { in: await actorIds(f.actor) } });
  if (f.actorType) and.push({ actorType: f.actorType });
  if (f.tenantId) and.push({ tenantId: f.tenantId === "PLATFORM" ? null : f.tenantId });
  if (f.action) and.push({ action: { startsWith: f.action, mode: "insensitive" } });
  if (f.from || f.to) and.push({ createdAt: { ...(f.from ? { gte: startOf(f.from) } : {}), ...(f.to ? { lte: endOf(f.to) } : {}) } });
  return and.length ? { AND: and } : {};
}

const SELECT = {
  id: true,
  createdAt: true,
  tenantId: true,
  actorType: true,
  actorId: true,
  module: true,
  action: true,
  targetType: true,
  targetId: true,
  ip: true,
  userAgent: true,
  beforeJson: true,
  afterJson: true,
} satisfies Prisma.ActivityLogSelect;

type Row = Prisma.ActivityLogGetPayload<{ select: typeof SELECT }>;

/** Who did it, by e-mail where we can tell (ids of deleted people stay as ids). */
async function actorLabels(rows: Row[]): Promise<Map<string, string>> {
  const ids = (t: string) => [...new Set(rows.filter((r) => r.actorType === t && r.actorId).map((r) => r.actorId!))];
  const [staff, users, clients] = await Promise.all([
    prisma.platformUser.findMany({ where: { id: { in: ids("PLATFORM_USER") } }, select: { id: true, email: true } }),
    prisma.tenantUser.findMany({ where: { id: { in: ids("TENANT_USER") } }, select: { id: true, email: true } }),
    prisma.client.findMany({ where: { id: { in: ids("CLIENT") } }, select: { id: true, email: true } }),
  ]);
  return new Map([...staff, ...users, ...clients].map((u) => [u.id, u.email ?? u.id]));
}

export type AuditRow = {
  id: string;
  at: string;
  tenantId: string | null;
  tenantName: string | null;
  actorType: string;
  actorId: string | null;
  actor: string | null;
  module: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ip: string | null;
  userAgent: string | null;
  before: unknown;
  after: unknown;
};

async function shape(rows: Row[]): Promise<AuditRow[]> {
  const [labels, tenantNames] = await Promise.all([actorLabels(rows), tenantNamesById(rows.map((r) => r.tenantId))]);
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    tenantId: r.tenantId,
    tenantName: r.tenantId ? (tenantNames.get(r.tenantId) ?? null) : null,
    actorType: r.actorType,
    actorId: r.actorId,
    actor: r.actorId ? (labels.get(r.actorId) ?? r.actorId) : null,
    module: r.module,
    action: r.action,
    targetType: r.targetType,
    targetId: r.targetId,
    ip: r.ip,
    userAgent: r.userAgent,
    before: r.beforeJson,
    after: r.afterJson,
  }));
}

/** Newest first, keyset-paged by (createdAt, id). Call in platform context. */
export async function listAudit(q: z.infer<typeof AuditListQuery>) {
  const where = await auditWhere(q);
  const rows = await prisma.activityLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    select: SELECT,
  });
  const more = rows.length > q.limit;
  const page = more ? rows.slice(0, q.limit) : rows;
  return { rows: await shape(page), nextCursor: more ? page[page.length - 1].id : null };
}

/** An exported file never grows past this; narrow the filters for more. */
export const EXPORT_MAX_ROWS = 50_000;

/** Quote a CSV cell; a leading = + - @ is neutralised so spreadsheets don't run it as a formula. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "string" ? v : JSON.stringify(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const HEADER = ["time_utc", "tenant_id", "tenant", "actor_type", "actor_id", "actor", "module", "action", "target_type", "target_id", "ip", "user_agent", "before", "after"];

/** The filtered log as CSV, oldest first, in batches so memory stays flat per batch. */
export async function auditCsv(f: AuditFilter): Promise<{ csv: string; rows: number; truncated: boolean }> {
  const where = await auditWhere(f);
  const lines = [HEADER.join(",")];
  let cursor: string | undefined;
  let count = 0;
  let truncated = false;
  for (;;) {
    const batch = await prisma.activityLog.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 1000,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: SELECT,
    });
    if (!batch.length) break;
    for (const r of await shape(batch)) {
      if (count >= EXPORT_MAX_ROWS) {
        truncated = true;
        break;
      }
      lines.push([r.at, r.tenantId, r.tenantName, r.actorType, r.actorId, r.actor, r.module, r.action, r.targetType, r.targetId, r.ip, r.userAgent, r.before, r.after].map(csvCell).join(","));
      count++;
    }
    if (truncated || batch.length < 1000) break;
    cursor = batch[batch.length - 1].id;
  }
  return { csv: lines.join("\r\n") + "\r\n", rows: count, truncated };
}
