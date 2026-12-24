import { z } from "zod";
import type { PartyRoleType } from "@/lib/generated/prisma/client";

/**
 * DM-004: role-specific terms on PartyRole.terms. Backfilled roles start
 * empty: while the legacy tables stay authoritative (Client billing terms,
 * Transporter ownership), copying them here would only create a second copy
 * to drift. Terms set here are the ones the legacy tables have no place for.
 */
const days = z.number().int().min(0).max(365);

export const ROLE_TERMS = {
  CUSTOMER: z.object({ paymentTermsDays: days.optional(), notes: z.string().max(500).optional() }).strict(),
  CLIENT_ACCOUNT_HOLDER: z.object({ notes: z.string().max(500).optional() }).strict(),
  SUPPLIER: z.object({ paymentTermsDays: days.optional(), notes: z.string().max(500).optional() }).strict(),
  TRANSPORTER: z.object({ paymentTermsDays: days.optional(), notes: z.string().max(500).optional() }).strict(),
  INTERNAL_COMPANY: z.object({ notes: z.string().max(500).optional() }).strict(),
  EXTERNAL_STATION_OWNER: z.object({ notes: z.string().max(500).optional() }).strict(),
} as const satisfies Record<PartyRoleType, z.ZodType>;

export function parseRoleTerms(role: PartyRoleType, terms: unknown) {
  return ROLE_TERMS[role].parse(terms ?? {});
}

export const ROLE_LABEL: Record<PartyRoleType, string> = {
  CUSTOMER: "Customer",
  CLIENT_ACCOUNT_HOLDER: "Client account",
  SUPPLIER: "Supplier",
  TRANSPORTER: "Transporter",
  INTERNAL_COMPANY: "Own company",
  EXTERNAL_STATION_OWNER: "Station owner",
};

/** Legacy tables a role can come from; the same names the ledger tags lines with (JournalLine.partyType). */
export const SOURCE_TYPES = ["Customer", "Client", "Organization", "Supplier", "Transporter"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Where each legacy row is managed today, for links from the party screen. */
export function sourceHref(sourceType: string | null, sourceId: string | null): string | null {
  if (!sourceType || !sourceId) return null;
  switch (sourceType) {
    case "Customer": return `/admin/fleet/customers/${sourceId}`;
    case "Supplier": return `/admin/fleet/suppliers/${sourceId}`;
    case "Transporter": return `/admin/fleet/transporters/${sourceId}`;
    case "Organization": return `/admin/workspace/organizations/${sourceId}`;
    case "Client": return `/admin/station/clients/${sourceId}`;
    default: return null;
  }
}
