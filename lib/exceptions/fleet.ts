import type { ExceptionSeverity, IncidentType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { BLOCKING, DOC_LABEL, businessToday, daysLeft } from "@/lib/fleet/compliance";
import { INCIDENT_LABEL } from "@/lib/fleet/incidents";
import { dueAtFor } from "./rules";

/**
 * EXC-001 (US-7.1): fleet items in the same exceptions inbox. Trip incidents
 * and expiring documents keep their own records and screens (FLT-006,
 * FLT-007); the inbox lists the open ones next to station exceptions, with a
 * severity and deadline from the same SLA table, and links to where they are
 * dealt with. Read-only here: no copy is made, so nothing can drift.
 */
export type FleetException = {
  id: string;
  source: "trip_incident" | "document_expiry" | "receipt_shortage";
  title: string;
  kind: string;
  severity: ExceptionSeverity;
  dueAt: Date;
  overdue: boolean;
  where: string;
  href: string;
  createdAt: Date;
};

const INCIDENT_SEVERITY: Record<IncidentType, ExceptionSeverity> = {
  ROBBERY: "CRITICAL", ACCIDENT: "CRITICAL", SPILL: "HIGH", DIVERSION: "HIGH", BREAKDOWN: "MEDIUM", OTHER: "MEDIUM",
};

/** Blocking documents that expired or expire within this many days are listed. */
export const DOC_WARN_DAYS = 7;
/**
 * EXC-001: disputed receipts (three-way match, INV-001) are listed for this
 * many days after the match. There is no "settled" state on a receipt yet, so
 * the window keeps old disputes from staying in the inbox forever.
 */
export const RECEIPT_DISPUTE_DAYS = 30;

type MatchSnapshot = { chargeable?: number; shortage?: number; attribution?: string; reasons?: string[]; product?: string };
const ATTRIBUTION: Record<string, string> = { TRANSPORTER: "the transporter", SUPPLIER: "the supplier", UNASSIGNED: "nobody yet (supplier type not set)" };

/** Pure: an inbox row for a disputed receipt. */
export function receiptShortageRow(a: { id: string; matchedAt: Date; snapshot: MatchSnapshot | null; waybillId: string; waybillNumber: string | null; station: string }, now: Date): FleetException {
  const s = a.snapshot ?? {};
  const chargeable = Number(s.chargeable ?? 0);
  const severity: ExceptionSeverity = chargeable > 0 ? "HIGH" : "MEDIUM";
  const dueAt = dueAtFor(severity, a.matchedAt);
  const what = chargeable > 0 ? `${chargeable.toLocaleString("en-NG")} L chargeable shortage` : s.reasons?.[0]?.replace(/\.$/, "") ?? "receipt doesn't match the waybill";
  return {
    id: `receipt:${a.id}`,
    source: "receipt_shortage",
    title: `${a.station}: ${what} on waybill ${a.waybillNumber ?? "(no number)"}${chargeable > 0 && s.attribution ? `, chargeable to ${ATTRIBUTION[s.attribution] ?? s.attribution.toLowerCase()}` : ""}`,
    kind: "Receipt shortage",
    severity,
    dueAt,
    overdue: dueAt < now,
    where: a.station,
    href: `/admin/station/waybills/${a.waybillId}`,
    createdAt: a.matchedAt,
  };
}

export async function fleetExceptions(tenantId: string, now = new Date()): Promise<FleetException[]> {
  const today = businessToday(now);
  const horizon = new Date(today.getTime() + DOC_WARN_DAYS * 86_400_000);
  const [incidents, docs, disputed] = await Promise.all([
    prisma.tripIncident.findMany({
      where: { tenantId, status: "OPEN" },
      select: { id: true, type: true, occurredAt: true, createdAt: true, location: true, transportId: true, transport: { select: { destination: true, truck: { select: { name: true } }, oneTimeTruckPlate: true } } },
      orderBy: { occurredAt: "asc" },
      take: 500,
    }),
    prisma.complianceDocument.findMany({
      where: { tenantId, type: { in: [...BLOCKING] } },
      orderBy: { expiresAt: "desc" },
      select: { id: true, type: true, expiresAt: true, createdAt: true, truckId: true, driverId: true, truck: { select: { name: true } }, driver: { select: { firstName: true, lastName: true } } },
      take: 5000,
    }),
    prisma.waybillAllocation.findMany({
      where: { tenantId, matchStatus: "DISPUTED", status: { not: "CANCELLED" }, matchedAt: { gte: new Date(now.getTime() - RECEIPT_DISPUTE_DAYS * 86_400_000) } },
      select: { id: true, matchedAt: true, matchSnapshot: true, waybillId: true, waybill: { select: { number: true } }, station: { select: { name: true } } },
      orderBy: { matchedAt: "asc" },
      take: 500,
    }),
  ]);

  const out: FleetException[] = incidents.map((i) => {
    const severity = INCIDENT_SEVERITY[i.type];
    const dueAt = dueAtFor(severity, i.createdAt);
    const truck = i.transport.truck?.name ?? i.transport.oneTimeTruckPlate ?? "Trip";
    return {
      id: `incident:${i.id}`,
      source: "trip_incident",
      title: `${INCIDENT_LABEL[i.type]}: ${truck} to ${i.transport.destination}${i.location ? ` (near ${i.location})` : ""}`,
      kind: "Trip incident",
      severity,
      dueAt,
      overdue: dueAt < now,
      where: truck,
      href: `/admin/fleet/transports/${i.transportId}`,
      createdAt: i.createdAt,
    };
  });

  // Only the latest document of each type per truck/driver counts (a renewal replaces it).
  const seen = new Set<string>();
  for (const d of docs) {
    const key = `${d.truckId ?? ""}:${d.driverId ?? ""}:${d.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (d.expiresAt > horizon) continue;
    const left = daysLeft(d.expiresAt, today);
    const who = d.truck?.name ?? ([d.driver?.firstName, d.driver?.lastName].filter(Boolean).join(" ") || "Driver");
    // A document is valid through its expiry date; it blocks dispatch from the day after.
    const dueAt = new Date(d.expiresAt.getTime() + 86_400_000);
    out.push({
      id: `document:${d.id}`,
      source: "document_expiry",
      title: `${who}: ${DOC_LABEL[d.type]} ${left < 0 ? `expired ${-left} day${left === -1 ? "" : "s"} ago` : left === 0 ? "expires today" : `expires in ${left} day${left === 1 ? "" : "s"}`}`,
      kind: "Document expiry",
      severity: left < 0 ? "HIGH" : "MEDIUM",
      dueAt,
      overdue: left < 0,
      where: who,
      href: d.truckId ? `/admin/fleet/trucks/${d.truckId}` : `/admin/fleet/drivers/${d.driverId}`,
      createdAt: d.createdAt,
    });
  }
  for (const a of disputed) {
    if (!a.matchedAt) continue;
    out.push(receiptShortageRow({ id: a.id, matchedAt: a.matchedAt, snapshot: a.matchSnapshot as MatchSnapshot | null, waybillId: a.waybillId, waybillNumber: a.waybill.number, station: a.station.name }, now));
  }
  return out;
}
