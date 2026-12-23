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
  source: "trip_incident" | "document_expiry";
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

export async function fleetExceptions(tenantId: string, now = new Date()): Promise<FleetException[]> {
  const today = businessToday(now);
  const horizon = new Date(today.getTime() + DOC_WARN_DAYS * 86_400_000);
  const [incidents, docs] = await Promise.all([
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
  return out;
}
