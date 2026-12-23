import { prisma } from "@/lib/db/client";
import type { PartyKind, PartyRoleType } from "@/lib/generated/prisma/client";
import { partyMatchKey, phoneKey } from "./dedupe";
import type { SourceType } from "./terms";

/**
 * DM-004 migration path: one Party per legacy counterparty row, linked through
 * PartyRole(sourceType, sourceId). Additive and idempotent: rows already
 * linked are skipped, nothing on the legacy tables changes, and no balance is
 * copied (balances come from the ledger). Duplicates across tables are not
 * merged here; the dedupe assistant suggests them and a person confirms.
 *
 *   Customer      → CUSTOMER
 *   Client        → CLIENT_ACCOUNT_HOLDER (the company part; logins stay on Client)
 *   Supplier      → SUPPLIER
 *   Transporter   → TRANSPORTER
 *   Organization  → INTERNAL_COMPANY (INTERNAL) or EXTERNAL_STATION_OWNER + CUSTOMER (EXTERNAL)
 */
export type PartyDraft = {
  sourceType: SourceType;
  sourceId: string;
  kind: PartyKind;
  legalName: string;
  tradingName: string | null;
  rcNumber: string | null;
  tin: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  state: string | null;
  lga: string | null;
  contactPerson: string | null;
  contactPhone: string | null;
  active: boolean;
  roles: PartyRoleType[];
};

const s = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

type Contact = { email?: string | null; phone?: string | null; address?: string | null; state?: string | null; lga?: string | null; contactPerson?: string | null; contactPhone?: string | null };
const contact = (r: Contact) => ({ email: s(r.email), phone: s(r.phone), address: s(r.address), state: s(r.state), lga: s(r.lga), contactPerson: s(r.contactPerson), contactPhone: s(r.contactPhone) });
const blank = { tradingName: null, rcNumber: null, tin: null };

/** Map one legacy row to the party it becomes. Exported for tests. */
export const draftFrom = {
  customer: (c: { id: string; name: string } & Contact): PartyDraft => ({ sourceType: "Customer", sourceId: c.id, kind: "ORGANIZATION", legalName: c.name.trim(), ...blank, ...contact(c), active: true, roles: ["CUSTOMER"] }),
  supplier: (c: { id: string; name: string } & Contact): PartyDraft => ({ sourceType: "Supplier", sourceId: c.id, kind: "ORGANIZATION", legalName: c.name.trim(), ...blank, ...contact(c), active: true, roles: ["SUPPLIER"] }),
  transporter: (t: { id: string; name: string; registrationNumber?: string | null; isActive: boolean } & Contact): PartyDraft => ({
    sourceType: "Transporter", sourceId: t.id, kind: "ORGANIZATION", legalName: t.name.trim(), ...blank, rcNumber: s(t.registrationNumber), ...contact(t),
    active: t.isActive, roles: ["TRANSPORTER"],
  }),
  organization: (o: { id: string; name: string; type: "INTERNAL" | "EXTERNAL"; companyEmail?: string | null; companyPhone?: string | null; isActive: boolean } & Contact): PartyDraft => ({
    sourceType: "Organization", sourceId: o.id, kind: "ORGANIZATION", legalName: o.name.trim(), ...blank,
    ...contact({ ...o, email: o.companyEmail, phone: o.companyPhone }),
    active: o.isActive, roles: o.type === "INTERNAL" ? ["INTERNAL_COMPANY"] : ["EXTERNAL_STATION_OWNER", "CUSTOMER"],
  }),
  client: (c: { id: string; email: string; companyName?: string | null; firstName?: string | null; lastName?: string | null; phone?: string | null; rcNumber?: string | null; tin?: string | null; address?: string | null; contactPerson?: string | null; status?: string | null }): PartyDraft => {
    const person = [c.firstName, c.lastName].map((x) => s(x)).filter(Boolean).join(" ");
    const company = s(c.companyName);
    return {
      sourceType: "Client", sourceId: c.id, kind: company ? "ORGANIZATION" : "PERSON", legalName: company ?? (person || c.email),
      tradingName: null, rcNumber: s(c.rcNumber), tin: s(c.tin),
      email: s(c.email), phone: s(c.phone), address: s(c.address), state: null, lga: null, contactPerson: s(c.contactPerson) ?? (company && person ? person : null), contactPhone: null,
      active: c.status !== "SUSPENDED", roles: ["CLIENT_ACCOUNT_HOLDER"],
    };
  },
};

/** Every legacy row in the tenant that has no party yet. */
export async function unlinkedDrafts(tenantId: string): Promise<PartyDraft[]> {
  const linked = await prisma.partyRole.findMany({ where: { tenantId, sourceType: { not: null } }, select: { sourceType: true, sourceId: true } });
  const done = new Set(linked.map((l) => `${l.sourceType}:${l.sourceId}`));
  const [customers, suppliers, transporters, organizations, clients] = await Promise.all([
    prisma.customer.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } }),
    prisma.supplier.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } }),
    prisma.transporter.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } }),
    prisma.organization.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } }),
    prisma.client.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
      select: { id: true, email: true, companyName: true, firstName: true, lastName: true, phone: true, rcNumber: true, tin: true, address: true, contactPerson: true, status: true },
    }),
  ]);
  const drafts = [
    ...customers.map(draftFrom.customer),
    ...suppliers.map(draftFrom.supplier),
    ...transporters.map(draftFrom.transporter),
    ...organizations.map(draftFrom.organization),
    ...clients.map(draftFrom.client),
  ];
  return drafts.filter((d) => !done.has(`${d.sourceType}:${d.sourceId}`));
}

export type BackfillResult = { dryRun: boolean; created: number; skipped: number; bySource: Record<string, number>; sample: { sourceType: string; legalName: string; roles: PartyRoleType[] }[] };

/** Create the missing parties. With `dryRun` nothing is written; the result says what would be. */
export async function backfillParties(tenantId: string, opts: { dryRun: boolean }): Promise<BackfillResult> {
  const drafts = await unlinkedDrafts(tenantId);
  const bySource: Record<string, number> = {};
  for (const d of drafts) bySource[d.sourceType] = (bySource[d.sourceType] ?? 0) + 1;
  const sample = drafts.slice(0, 20).map((d) => ({ sourceType: d.sourceType, legalName: d.legalName, roles: d.roles }));
  if (opts.dryRun) return { dryRun: true, created: drafts.length, skipped: 0, bySource, sample };

  let created = 0, skipped = 0;
  for (const d of drafts) {
    try {
      // One nested create: the party and its roles land together or not at all.
      await prisma.party.create({
        data: {
          tenantId, kind: d.kind, legalName: d.legalName, tradingName: d.tradingName, matchKey: partyMatchKey(d.legalName),
          rcNumber: d.rcNumber, tin: d.tin, email: d.email, phone: d.phone, phoneKey: phoneKey(d.phone ?? d.contactPhone),
          address: d.address, state: d.state, lga: d.lga, contactPerson: d.contactPerson, contactPhone: d.contactPhone,
          status: d.active ? "ACTIVE" : "INACTIVE",
          roles: { create: d.roles.map((role) => ({ tenantId, role, sourceType: d.sourceType, sourceId: d.sourceId })) },
        },
      });
      created += 1;
    } catch (e) {
      // Another run linked this row first (unique tenant+source+role): nothing to do.
      if ((e as { code?: string }).code !== "P2002") throw e;
      skipped += 1;
    }
  }
  return { dryRun: false, created, skipped, bySource, sample };
}
