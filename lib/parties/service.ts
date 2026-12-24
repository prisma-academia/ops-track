import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { PartyRoleType, Prisma } from "@/lib/generated/prisma/client";
import { moneyString } from "@/lib/shared/money";
import { signedBalance } from "@/lib/ledger/journal-rules";
import { findDuplicates, REASON_LABEL, type DuplicateReason } from "./dedupe";
import { ROLE_LABEL, sourceHref } from "./terms";

/** DM-004: reads and the human-confirmed merge behind the counterparties screen. */

const LIST_SELECT = {
  id: true, kind: true, legalName: true, tradingName: true, tin: true, rcNumber: true, email: true, phone: true, state: true, status: true, mergedIntoId: true, createdAt: true,
  roles: { select: { id: true, role: true, sourceType: true, sourceId: true, active: true } },
} satisfies Prisma.PartySelect;

export async function listParties(tenantId: string, q: { search?: string; role?: PartyRoleType; status?: "ACTIVE" | "INACTIVE" | "MERGED"; take: number; skip: number }) {
  const where: Prisma.PartyWhereInput = {
    tenantId,
    status: q.status ?? { not: "MERGED" },
    ...(q.role ? { roles: { some: { role: q.role } } } : {}),
    ...(q.search
      ? { OR: [{ legalName: { contains: q.search, mode: "insensitive" } }, { tradingName: { contains: q.search, mode: "insensitive" } }, { tin: { contains: q.search } }, { phone: { contains: q.search } }, { email: { contains: q.search, mode: "insensitive" } }] }
      : {}),
  };
  const [total, items] = await Promise.all([
    prisma.party.count({ where }),
    prisma.party.findMany({ where, orderBy: { legalName: "asc" }, take: q.take, skip: q.skip, select: LIST_SELECT }),
  ]);
  return { total, items };
}

/**
 * A party's balances, straight from the ledger: the journal lines tagged with
 * any legacy row linked to it, per account. Nothing is stored on the party.
 */
export async function partyBalances(tenantId: string, links: { sourceType: string | null; sourceId: string | null }[]) {
  const pairs = links.filter((l): l is { sourceType: string; sourceId: string } => !!l.sourceType && !!l.sourceId);
  if (!pairs.length) return [];
  const sums = await prisma.journalLine.groupBy({
    by: ["accountId"],
    where: { tenantId, OR: pairs.map((p) => ({ partyType: p.sourceType, partyId: p.sourceId })) },
    _sum: { debit: true, credit: true },
  });
  if (!sums.length) return [];
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId, id: { in: sums.map((x) => x.accountId) } }, select: { id: true, code: true, name: true, type: true } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return sums
    .flatMap((x) => {
      const a = byId.get(x.accountId);
      if (!a) return [];
      const debit = moneyString(x._sum.debit ?? 0), credit = moneyString(x._sum.credit ?? 0);
      return [{ accountId: a.id, code: a.code, name: a.name, type: a.type, debit, credit, balance: moneyString(signedBalance(a.type, debit, credit)) }];
    })
    .sort((x, y) => x.code.localeCompare(y.code));
}

export async function getParty(tenantId: string, id: string) {
  const party = await prisma.party.findFirst({
    where: { id, tenantId },
    include: { roles: { orderBy: { createdAt: "asc" } }, mergedInto: { select: { id: true, legalName: true } }, mergedFrom: { select: { id: true, legalName: true, mergedAt: true } } },
  });
  if (!party) throw new DomainError(404, "not_found", "Counterparty not found.");
  const balances = await partyBalances(tenantId, party.roles);
  return {
    party: { ...party, roles: party.roles.map((r) => ({ ...r, label: ROLE_LABEL[r.role], href: sourceHref(r.sourceType, r.sourceId) })) },
    balances,
  };
}

/** Suggested duplicates among active parties, with both sides and the reasons, best first. */
export async function duplicateSuggestions(tenantId: string, limit = 100) {
  const [parties, dismissed] = await Promise.all([
    prisma.party.findMany({ where: { tenantId, status: { not: "MERGED" } }, select: { ...LIST_SELECT, matchKey: true, phoneKey: true } }),
    prisma.partyDuplicateDismissal.findMany({ where: { tenantId }, select: { partyAId: true, partyBId: true } }),
  ]);
  const byId = new Map(parties.map((p) => [p.id, p]));
  const pairs = findDuplicates(parties, dismissed.map((d) => [d.partyAId, d.partyBId] as [string, string]), limit);
  return pairs.map((p) => ({
    score: p.score,
    reasons: p.reasons.map((r: DuplicateReason) => ({ code: r, label: REASON_LABEL[r] })),
    a: summary(byId.get(p.aId)!),
    b: summary(byId.get(p.bId)!),
  }));
}

function summary(p: { id: string; legalName: string; tin: string | null; rcNumber: string | null; phone: string | null; email: string | null; status: string; roles: { role: PartyRoleType; sourceType: string | null }[] }) {
  return { id: p.id, legalName: p.legalName, tin: p.tin, rcNumber: p.rcNumber, phone: p.phone, email: p.email, status: p.status, roles: p.roles.map((r) => ({ role: r.role, label: ROLE_LABEL[r.role], sourceType: r.sourceType })) };
}

const FILLABLE = ["tradingName", "rcNumber", "tin", "email", "phone", "phoneKey", "address", "state", "lga", "contactPerson", "contactPhone"] as const;

/**
 * Merge `mergeId` into `keepId` after a person confirmed they are one party.
 * Roles (and so the ledger lines tagged through them) move to the kept party;
 * its empty fields are filled from the merged one; the merged party stays as a
 * MERGED tombstone pointing at the survivor. No money moves and no legacy row
 * changes. Returns the role ids that moved, so an undo can be traced.
 */
export async function mergeParties(input: { tenantId: string; keepId: string; mergeId: string; actorId: string }) {
  if (input.keepId === input.mergeId) throw new DomainError(400, "validation_error", "Choose two different counterparties.");
  return prisma.$transaction(async (tx) => {
    const [keep, merge] = await Promise.all([
      tx.party.findFirst({ where: { id: input.keepId, tenantId: input.tenantId } }),
      tx.party.findFirst({ where: { id: input.mergeId, tenantId: input.tenantId }, include: { roles: { select: { id: true } } } }),
    ]);
    if (!keep || !merge) throw new DomainError(404, "not_found", "Counterparty not found.");
    if (keep.status === "MERGED" || merge.status === "MERGED") throw new DomainError(409, "party_already_merged", "One of these counterparties has already been merged.");
    if (keep.tin && merge.tin && keep.tin.replace(/\W/g, "").toUpperCase() !== merge.tin.replace(/\W/g, "").toUpperCase()) {
      throw new DomainError(409, "party_tin_conflict", "These counterparties have different TINs, so they are different businesses.");
    }
    const fill: Prisma.PartyUpdateInput = {};
    for (const f of FILLABLE) if (!keep[f] && merge[f]) (fill as Record<string, unknown>)[f] = merge[f];
    if (keep.status === "INACTIVE" && merge.status === "ACTIVE") fill.status = "ACTIVE";
    const roleIds = merge.roles.map((r) => r.id);
    // Conditional writes: a merge running at the same time on either party loses here instead of chaining.
    const tomb = await tx.party.updateMany({
      where: { id: merge.id, tenantId: input.tenantId, status: { not: "MERGED" } },
      // DM-004 un-merge: remember what this merge moved and filled, so it can be undone exactly.
      data: { status: "MERGED", mergedIntoId: keep.id, mergedAt: new Date(), mergedById: input.actorId, mergeMovedRoleIds: roleIds, mergeFilledFields: Object.keys(fill).filter((k) => k !== "status") },
    });
    const live = await tx.party.updateMany({ where: { id: keep.id, tenantId: input.tenantId, status: { not: "MERGED" } }, data: { updatedAt: new Date() } });
    if (tomb.count !== 1 || live.count !== 1) throw new DomainError(409, "party_already_merged", "One of these counterparties has already been merged.");
    await tx.partyRole.updateMany({ where: { tenantId: input.tenantId, partyId: merge.id }, data: { partyId: keep.id } });
    // Earlier merges into the merged party now point at the survivor (no chains).
    await tx.party.updateMany({ where: { tenantId: input.tenantId, mergedIntoId: merge.id }, data: { mergedIntoId: keep.id } });
    const kept = Object.keys(fill).length ? await tx.party.update({ where: { id: keep.id }, data: fill }) : keep;
    return { party: kept, movedRoleIds: roleIds, filled: Object.keys(fill) };
  });
}

/** "Not the same": stop suggesting this pair. */
export async function dismissDuplicate(input: { tenantId: string; aId: string; bId: string; actorId: string }) {
  const [partyAId, partyBId] = input.aId < input.bId ? [input.aId, input.bId] : [input.bId, input.aId];
  if (partyAId === partyBId) throw new DomainError(400, "validation_error", "Choose two different counterparties.");
  const found = await prisma.party.count({ where: { tenantId: input.tenantId, id: { in: [partyAId, partyBId] } } });
  if (found !== 2) throw new DomainError(404, "not_found", "Counterparty not found.");
  await prisma.partyDuplicateDismissal.upsert({
    where: { tenantId_partyAId_partyBId: { tenantId: input.tenantId, partyAId, partyBId } },
    update: {},
    create: { tenantId: input.tenantId, partyAId, partyBId, dismissedById: input.actorId },
  });
  return { partyAId, partyBId };
}
