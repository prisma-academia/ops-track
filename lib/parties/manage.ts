import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { PartyRoleType, Prisma } from "@/lib/generated/prisma/client";
import { partyMatchKey, phoneKey } from "./dedupe";
import { parseRoleTerms } from "./terms";

/**
 * DM-004: counterparties made by hand (a business that is not yet a customer,
 * supplier, client or transporter row), roles added by hand, and undoing a
 * merge. Roles added here have no legacy source (sourceType null), so they
 * carry no ledger balance until postings are tagged with the party.
 */

export const PARTY_ROLES = ["CUSTOMER", "CLIENT_ACCOUNT_HOLDER", "SUPPLIER", "TRANSPORTER", "INTERNAL_COMPANY", "EXTERNAL_STATION_OWNER"] as const;

const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const PartyCreateInput = z.object({
  kind: z.enum(["ORGANIZATION", "PERSON"]).default("ORGANIZATION"),
  legalName: z.string().trim().min(2).max(160),
  tradingName: opt(160),
  rcNumber: opt(40),
  tin: opt(40),
  email: z.string().trim().email().max(160).nullish().or(z.literal("")).transform((v) => (v ? v : null)),
  phone: opt(40),
  address: opt(300),
  state: opt(60),
  lga: opt(60),
  contactPerson: opt(120),
  contactPhone: opt(40),
  roles: z.array(z.enum(PARTY_ROLES)).min(1).max(6).transform((r) => [...new Set(r)]),
});

export const RoleInput = z.object({
  role: z.enum(PARTY_ROLES),
  terms: z.record(z.string(), z.unknown()).default({}),
});

export async function createParty(tenantId: string, input: z.infer<typeof PartyCreateInput>) {
  const { roles, ...fields } = input;
  return prisma.party.create({
    data: {
      tenantId,
      ...fields,
      matchKey: partyMatchKey(fields.legalName),
      phoneKey: phoneKey(fields.phone ?? fields.contactPhone),
      roles: { create: roles.map((role) => ({ tenantId, role })) },
    },
    include: { roles: true },
  });
}

async function liveParty(tenantId: string, partyId: string) {
  const party = await prisma.party.findFirst({ where: { id: partyId, tenantId }, select: { id: true, status: true } });
  if (!party) throw new DomainError(404, "not_found", "Counterparty not found.");
  if (party.status === "MERGED") throw new DomainError(409, "party_already_merged", "This counterparty was merged; change the one it was merged into.");
  return party;
}

/** Add a role by hand. A party plays each hand-added role once (roles from legacy records are separate). */
export async function addPartyRole(tenantId: string, partyId: string, input: z.infer<typeof RoleInput>) {
  await liveParty(tenantId, partyId);
  let terms: Prisma.InputJsonValue;
  try {
    terms = parseRoleTerms(input.role as PartyRoleType, input.terms) as Prisma.InputJsonValue;
  } catch {
    throw new DomainError(400, "validation_error", "These terms don't fit this role.");
  }
  const existing = await prisma.partyRole.findFirst({ where: { tenantId, partyId, role: input.role, sourceType: null } });
  if (existing) {
    if (existing.active) throw new DomainError(409, "party_role_exists", "This counterparty already has that role.");
    return prisma.partyRole.update({ where: { id: existing.id }, data: { active: true, terms } });
  }
  return prisma.partyRole.create({ data: { tenantId, partyId, role: input.role, terms } });
}

/** Switch a role off or on (it stays linked, so balances keep showing). */
export async function setPartyRoleActive(tenantId: string, partyId: string, roleId: string, active: boolean) {
  await liveParty(tenantId, partyId);
  const r = await prisma.partyRole.updateMany({ where: { id: roleId, tenantId, partyId }, data: { active } });
  if (r.count !== 1) throw new DomainError(404, "not_found", "Role not found.");
  return { id: roleId, active };
}

/**
 * Undo a merge: the merged party comes back as its own counterparty, the
 * roles the merge moved go back to it, and fields the merge filled on the
 * survivor are cleared again when nobody has changed them since. Only the
 * most recent step can be undone: if the survivor was itself merged later,
 * undo that merge first. No money moves (balances follow the roles).
 */
export async function unmergeParty(input: { tenantId: string; mergedId: string; actorId: string }) {
  return prisma.$transaction(async (tx) => {
    const tomb = await tx.party.findFirst({ where: { id: input.mergedId, tenantId: input.tenantId } });
    if (!tomb) throw new DomainError(404, "not_found", "Counterparty not found.");
    if (tomb.status !== "MERGED" || !tomb.mergedIntoId) throw new DomainError(409, "party_not_merged", "This counterparty is not merged into another.");
    const survivor = await tx.party.findFirst({ where: { id: tomb.mergedIntoId, tenantId: input.tenantId } });
    if (!survivor) throw new DomainError(404, "not_found", "The counterparty it was merged into no longer exists.");
    if (survivor.status === "MERGED") throw new DomainError(409, "party_already_merged", "The counterparty it was merged into was merged again later. Undo that merge first.");

    // Conditional: two undos at once can't both run.
    const back = await tx.party.updateMany({
      where: { id: tomb.id, tenantId: input.tenantId, status: "MERGED", mergedIntoId: survivor.id },
      data: { status: "ACTIVE", mergedIntoId: null, mergedAt: null, mergedById: null, mergeMovedRoleIds: [], mergeFilledFields: [] },
    });
    if (back.count !== 1) throw new DomainError(409, "party_not_merged", "This merge was already undone.");

    const moved = tomb.mergeMovedRoleIds.length
      ? await tx.partyRole.updateMany({ where: { tenantId: input.tenantId, id: { in: tomb.mergeMovedRoleIds }, partyId: survivor.id }, data: { partyId: tomb.id } })
      : { count: 0 };

    // Clear a filled field only if it still holds the value the merge copied in.
    const clear: Record<string, null> = {};
    for (const f of tomb.mergeFilledFields) {
      const key = f as keyof typeof survivor;
      if (key in survivor && survivor[key] !== null && survivor[key] === tomb[key]) clear[f] = null;
    }
    if (Object.keys(clear).length) await tx.party.update({ where: { id: survivor.id }, data: clear as Prisma.PartyUpdateInput });

    return { partyId: tomb.id, survivorId: survivor.id, rolesMovedBack: moved.count, rolesExpected: tomb.mergeMovedRoleIds.length, clearedFields: Object.keys(clear) };
  });
}
