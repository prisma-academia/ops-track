import type { ComplianceDocType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { BLOCKING, DOC_LABEL, businessToday, daysLeft, docStatus, type DocStatus } from "./compliance";

/**
 * FLT-007 follow-up: the fleet-wide documents register. For every active
 * truck and driver, the latest document of each type and its status, plus
 * the blocking types not recorded at all ("not tracked": nothing blocks
 * until a document is recorded, D-43). The attention list is what needs
 * doing: expired, expiring within 30 days, and missing blocking documents.
 */

export type RegisterDoc = { id: string; type: ComplianceDocType; label: string; number: string | null; expiresAt: string; status: DocStatus; daysLeft: number; blocking: boolean };
export type RegisterSubject = { kind: "truck" | "driver"; id: string; name: string; transporter: string | null; documents: RegisterDoc[]; missing: string[]; blocked: boolean };
export type AttentionItem = { kind: "truck" | "driver"; id: string; name: string; transporter: string | null; what: string; status: DocStatus | "missing"; daysLeft: number | null; expiresAt: string | null; blocking: boolean };

const TRUCK_BLOCKING: ComplianceDocType[] = ["TRUCK_INSURANCE", "TRUCK_ROADWORTHINESS"];
const DRIVER_BLOCKING: ComplianceDocType[] = ["DRIVER_LICENCE"];

type Doc = { id: string; type: ComplianceDocType; number: string | null; expiresAt: Date };

function latestPerType(docs: Doc[], today: Date): RegisterDoc[] {
  const seen = new Set<ComplianceDocType>();
  const out: RegisterDoc[] = [];
  for (const d of [...docs].sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime())) {
    if (seen.has(d.type)) continue;
    seen.add(d.type);
    out.push({ id: d.id, type: d.type, label: DOC_LABEL[d.type], number: d.number, expiresAt: d.expiresAt.toISOString().slice(0, 10), status: docStatus(d.expiresAt, today), daysLeft: daysLeft(d.expiresAt, today), blocking: BLOCKING.has(d.type) });
  }
  return out;
}

/** Pure: subjects and the attention list, most urgent first. */
export function buildRegister(
  input: {
    trucks: Array<{ id: string; name: string; transporter: string | null; docs: Doc[] }>;
    drivers: Array<{ id: string; name: string; transporter: string | null; licenceExpiry: Date | null; docs: Doc[] }>;
  },
  today: Date,
) {
  const subjects: RegisterSubject[] = [];
  const attention: AttentionItem[] = [];
  const add = (kind: "truck" | "driver", s: { id: string; name: string; transporter: string | null }, documents: RegisterDoc[], blockingTypes: ComplianceDocType[], typedLicence: Date | null) => {
    const missing = blockingTypes.filter((t) => !documents.some((d) => d.type === t) && !(t === "DRIVER_LICENCE" && typedLicence));
    // A licence expiry typed on the driver record counts until a licence document exists (FLT-007).
    const typedExpired = !!typedLicence && !documents.some((d) => d.type === "DRIVER_LICENCE") && typedLicence < today;
    const blocked = typedExpired || documents.some((d) => d.blocking && d.status === "expired");
    subjects.push({ kind, id: s.id, name: s.name, transporter: s.transporter, documents, missing: missing.map((t) => DOC_LABEL[t]), blocked });
    for (const d of documents) {
      if (d.status === "valid") continue;
      attention.push({ kind, id: s.id, name: s.name, transporter: s.transporter, what: d.label, status: d.status, daysLeft: d.daysLeft, expiresAt: d.expiresAt, blocking: d.blocking });
    }
    if (typedLicence && !documents.some((d) => d.type === "DRIVER_LICENCE")) {
      const st = docStatus(typedLicence, today);
      if (st !== "valid") attention.push({ kind, id: s.id, name: s.name, transporter: s.transporter, what: "Driver's licence (typed on the driver)", status: st, daysLeft: daysLeft(typedLicence, today), expiresAt: typedLicence.toISOString().slice(0, 10), blocking: true });
    }
    for (const m of missing) attention.push({ kind, id: s.id, name: s.name, transporter: s.transporter, what: DOC_LABEL[m], status: "missing", daysLeft: null, expiresAt: null, blocking: true });
  };
  for (const t of input.trucks) add("truck", t, latestPerType(t.docs, today), TRUCK_BLOCKING, null);
  for (const d of input.drivers) add("driver", d, latestPerType(d.docs, today), DRIVER_BLOCKING, d.licenceExpiry);
  const rank = (a: AttentionItem) => (a.status === "expired" ? (a.blocking ? 0 : 1) : a.status === "expiring" ? 2 : 3);
  attention.sort((a, b) => rank(a) - rank(b) || (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || a.name.localeCompare(b.name));
  const count = (st: AttentionItem["status"]) => attention.filter((a) => a.status === st).length;
  return {
    subjects,
    attention,
    totals: { trucks: input.trucks.length, drivers: input.drivers.length, blocked: subjects.filter((s) => s.blocked).length, expired: count("expired"), expiring: count("expiring"), missing: count("missing") },
  };
}

export type ComplianceRegister = ReturnType<typeof buildRegister> & { today: string };

/** The register for the tenant's active trucks and drivers (either side can be left out by permission). */
export async function complianceRegister(tenantId: string, opts: { trucks: boolean; drivers: boolean }, today = businessToday()): Promise<ComplianceRegister> {
  const docSelect = { complianceDocuments: { select: { id: true, type: true, number: true, expiresAt: true } } } as const;
  const [trucks, drivers] = await Promise.all([
    opts.trucks ? prisma.truck.findMany({ where: { tenantId, isActive: true, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, plateNumber: true, transporter: { select: { name: true } }, ...docSelect } }) : [],
    opts.drivers
      ? prisma.driver.findMany({ where: { tenantId, isActive: true, status: "ACTIVE" }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], select: { id: true, firstName: true, lastName: true, licenseExpiryDate: true, transporter: { select: { name: true } }, ...docSelect } })
      : [],
  ]);
  const built = buildRegister(
    {
      trucks: trucks.map((t) => ({ id: t.id, name: t.plateNumber ? `${t.name} (${t.plateNumber})` : t.name, transporter: t.transporter?.name ?? null, docs: t.complianceDocuments })),
      drivers: drivers.map((d) => ({ id: d.id, name: `${d.firstName} ${d.lastName}`.trim(), transporter: d.transporter?.name ?? null, licenceExpiry: d.licenseExpiryDate, docs: d.complianceDocuments })),
    },
    today,
  );
  return { ...built, today: today.toISOString().slice(0, 10) };
}
