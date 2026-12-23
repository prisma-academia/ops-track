import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { getParty } from "@/lib/parties/service";
import { partyMatchKey, phoneKey } from "@/lib/parties/dedupe";
import { PARTY_OWNER_ONLY, PARTY_READ_ANY_OF } from "@/lib/parties/access";

/** DM-004: one counterparty, its roles (with links to the legacy records) and its balances from the ledger. */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: PARTY_READ_ANY_OF },
  handler: async ({ actor, params }) => getParty(actor.tenantId, params.id),
});

const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

/** DM-004: correct a counterparty's identity (name, TIN, RC number, contacts). Legacy records are not changed. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  body: z.object({
    kind: z.enum(["ORGANIZATION", "PERSON"]).optional(),
    legalName: z.string().trim().min(2).max(160).optional(),
    tradingName: opt(160).optional(),
    rcNumber: opt(40).optional(),
    tin: opt(40).optional(),
    email: z.string().trim().email().max(160).nullish().or(z.literal("")).transform((v) => (v ? v : null)).optional(),
    phone: opt(40).optional(),
    address: opt(300).optional(),
    state: opt(60).optional(),
    lga: opt(60).optional(),
    contactPerson: opt(120).optional(),
    contactPhone: opt(40).optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  }),
  handler: async ({ actor, body, params, meta }) => {
    const id = params.id;
    const before = await prisma.party.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!before) throw new DomainError(404, "not_found", "Counterparty not found.");
    if (before.status === "MERGED") throw new DomainError(409, "party_already_merged", "This counterparty was merged; edit the one it was merged into.");
    const data = {
      ...body,
      ...(body.legalName ? { matchKey: partyMatchKey(body.legalName) } : {}),
      ...(body.phone !== undefined || body.contactPhone !== undefined ? { phoneKey: phoneKey((body.phone !== undefined ? body.phone : before.phone) ?? (body.contactPhone !== undefined ? body.contactPhone : before.contactPhone)) } : {}),
    };
    const party = await prisma.party.update({ where: { id }, data });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "party.update", targetType: "Party", targetId: id, before: pick(before, Object.keys(body)), after: body, ip: meta.ip, userAgent: meta.userAgent });
    return { party };
  },
});

function pick(o: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));
}
