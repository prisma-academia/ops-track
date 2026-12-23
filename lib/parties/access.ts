import { PERMISSIONS } from "@/lib/auth/permissions";

/**
 * DM-004: who sees the counterparties screen. Anyone who can read one of the
 * legacy counterparty lists can read the parties built from them. Merges,
 * edits and the backfill are owner-only until a dedicated permission exists
 * (see the build log): a merge changes whose balances a party shows.
 */
export const PARTY_READ_ANY_OF = [
  PERMISSIONS.TENANT_FLEET_CUSTOMERS_READ.key,
  PERMISSIONS.TENANT_FLEET_SUPPLIERS_READ.key,
  PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key,
  PERMISSIONS.TENANT_FLEET_ORGANIZATIONS_READ.key,
  PERMISSIONS.TENANT_CLIENTS_READ.key,
] as const;

export const PARTY_OWNER_ONLY = "Only the workspace owner can change counterparties.";
