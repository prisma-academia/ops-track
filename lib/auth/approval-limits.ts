import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { ExpenseCategory } from "@/lib/generated/prisma/enums";

/**
 * ID-002 follow-up: approval limits per expense category or per station, on
 * top of the user's own limit (`TenantUser.approvalLimit`). Additive: every
 * limit that matches the item applies and the lowest wins, so a scoped limit
 * can only narrow what someone may approve, never widen it. Owners are never
 * limited, and amounts at or above the owner threshold in the policy still
 * need the owner. Tenant context.
 */
export const EXPENSE_CATEGORIES = Object.values(ExpenseCategory) as ExpenseCategory[];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  FUEL_FOR_GEN: "Fuel for generator",
  MAINTENANCE: "Maintenance",
  UTILITIES: "Utilities",
  STATIONERY: "Stationery",
  OTHER: "Other",
};

export const ScopedLimitBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("category"), category: z.enum(ExpenseCategory), amount: z.number().min(0).max(1_000_000_000) }),
  z.strictObject({ kind: z.literal("station"), stationId: z.string().min(1).max(100), amount: z.number().min(0).max(1_000_000_000) }),
]);
export type ScopedLimitInput = z.infer<typeof ScopedLimitBody>;

/** What an item is about, for picking the limits that apply. */
export type ApprovalScope = { category?: string | null; stationId?: string | null };

export type ScopedLimitRow = { id: string; kind: "category" | "station"; category: ExpenseCategory | null; stationId: string | null; label: string; amount: number; updatedAt: string };

const num = (v: { toString(): string }) => Number(v.toString());

export async function listUserApprovalLimits(tenantId: string, userId: string): Promise<ScopedLimitRow[]> {
  const rows = await prisma.userApprovalLimit.findMany({
    where: { tenantId, userId },
    select: { id: true, category: true, stationId: true, amount: true, updatedAt: true, station: { select: { name: true } } },
    orderBy: [{ category: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.category ? "category" : "station",
    category: r.category,
    stationId: r.stationId,
    label: r.category ? EXPENSE_CATEGORY_LABELS[r.category] : (r.station?.name ?? "Station"),
    amount: num(r.amount),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

/** Stations the owner can pick for a station limit. */
export async function approvalLimitStations(tenantId: string) {
  return prisma.station.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 500 });
}

/** Add or change one scoped limit. Returns the before/after amounts for the audit row. */
export async function setUserApprovalLimit(input: { tenantId: string; userId: string; actorId: string; limit: ScopedLimitInput }) {
  const { tenantId, userId, limit } = input;
  let label: string;
  if (limit.kind === "station") {
    const station = await prisma.station.findFirst({ where: { id: limit.stationId, tenantId }, select: { name: true } });
    if (!station) throw new DomainError(404, "not_found", "Station not found.");
    label = station.name;
  } else {
    label = EXPENSE_CATEGORY_LABELS[limit.category];
  }
  const key = limit.kind === "category" ? { category: limit.category } : { stationId: limit.stationId };
  const existing = await prisma.userApprovalLimit.findFirst({ where: { tenantId, userId, ...key }, select: { id: true, amount: true } });
  const row = existing
    ? await prisma.userApprovalLimit.update({ where: { id: existing.id, tenantId }, data: { amount: limit.amount, createdById: input.actorId }, select: { id: true } })
    : await prisma.userApprovalLimit.create({ data: { tenantId, userId, ...key, amount: limit.amount, createdById: input.actorId }, select: { id: true } });
  return { id: row.id, label, before: existing ? num(existing.amount) : null, after: limit.amount };
}

/** Remove one scoped limit (404 when it isn't this user's). */
export async function removeUserApprovalLimit(tenantId: string, userId: string, limitId: string) {
  const existing = await prisma.userApprovalLimit.findFirst({
    where: { id: limitId, tenantId, userId },
    select: { id: true, category: true, amount: true, station: { select: { name: true } } },
  });
  if (!existing) throw new DomainError(404, "not_found", "Approval limit not found.");
  await prisma.userApprovalLimit.delete({ where: { id: existing.id, tenantId } });
  return { id: existing.id, label: existing.category ? EXPENSE_CATEGORY_LABELS[existing.category] : (existing.station?.name ?? "Station"), amount: num(existing.amount) };
}

/** Pure: the lowest of the user's own limit and the scoped limits that match (null = no limit). */
export function effectiveLimit(base: number | null, scoped: Array<{ category: string | null; stationId: string | null; amount: number; label: string }>, scope: ApprovalScope | undefined) {
  let best: { limit: number; label: string | null } | null = base != null ? { limit: base, label: null } : null;
  for (const s of scoped) {
    const hit = (s.category && scope?.category && s.category === scope.category) || (s.stationId && scope?.stationId && s.stationId === scope.stationId);
    if (!hit) continue;
    if (!best || s.amount < best.limit) best = { limit: s.amount, label: s.label };
  }
  return best;
}

/** The scoped limits of several users that could match an item (one query). */
export async function scopedLimitsFor(tenantId: string, userIds: string[], scope: ApprovalScope | undefined) {
  const or = [scope?.category ? { category: scope.category as ExpenseCategory } : null, scope?.stationId ? { stationId: scope.stationId } : null].filter((x): x is NonNullable<typeof x> => !!x);
  if (!or.length || !userIds.length) return new Map<string, Array<{ category: string | null; stationId: string | null; amount: number; label: string }>>();
  const rows = await prisma.userApprovalLimit.findMany({
    where: { tenantId, userId: { in: userIds }, OR: or },
    select: { userId: true, category: true, stationId: true, amount: true, station: { select: { name: true } } },
  });
  const out = new Map<string, Array<{ category: string | null; stationId: string | null; amount: number; label: string }>>();
  for (const r of rows) {
    const list = out.get(r.userId) ?? [];
    list.push({ category: r.category, stationId: r.stationId, amount: num(r.amount), label: r.category ? EXPENSE_CATEGORY_LABELS[r.category] : (r.station?.name ?? "this station") });
    out.set(r.userId, list);
  }
  return out;
}
