import type { IncidentType, InsuranceClaimStatus } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { zWorkspaceUpload as zUploadedFile } from "@/lib/storage/file-ref-server";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { economicImpactForManualLossLog } from "@/lib/fleet/loss-attribution";
import { getAvailableVolume, recomputeTransportLoss } from "@/lib/fleet/transport-volume";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { statusStamps, tripFleetSettings, tripMachine } from "@/lib/fleet/trip";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import type { ProductLossType } from "@/lib/fleet/loss-types";
import { postIncidentRecoveryQuietly } from "@/lib/fleet/fleet-ledger";

/**
 * FLT-006 (US-9.5): incidents on a trip (breakdown, accident, robbery,
 * diversion, spill). Litres lost become a loss log with its economic impact
 * (who bears it), so the trip's deductions follow; cost covers towing,
 * repairs, police. An incident can end the trip as a total loss, and carries
 * the insurance claim through to what was recovered.
 */
export const INCIDENT_TYPES = ["BREAKDOWN", "ACCIDENT", "ROBBERY", "DIVERSION", "SPILL", "OTHER"] as const;
export const INCIDENT_LABEL: Record<IncidentType, string> = {
  BREAKDOWN: "Breakdown",
  ACCIDENT: "Accident",
  ROBBERY: "Robbery",
  DIVERSION: "Diversion",
  SPILL: "Spill",
  OTHER: "Other",
};
/** The product-loss category litres lost in each kind of incident fall under. */
export const INCIDENT_LOSS_TYPE: Record<IncidentType, ProductLossType> = {
  BREAKDOWN: "LEAKAGE",
  ACCIDENT: "ACCIDENT",
  ROBBERY: "THEFT",
  DIVERSION: "THEFT",
  SPILL: "SPILL",
  OTHER: "OTHERS",
};

export const incidentMachine = defineMachine<"OPEN" | "RESOLVED" | "TOTAL_LOSS", "resolve" | "total_loss" | "reopen">("trip_incident", {
  resolve: { from: ["OPEN"], to: "RESOLVED", label: "Resolve the incident" },
  total_loss: { from: ["OPEN"], to: "TOTAL_LOSS", label: "Declare a total loss" },
  reopen: { from: ["RESOLVED"], to: "OPEN", label: "Reopen the incident" },
});

export const ReportIncident = z.object({
  type: z.enum(INCIDENT_TYPES),
  occurredAt: z.string().datetime({ offset: true }),
  location: z.string().trim().max(200).optional(),
  description: z.string().trim().min(5).max(4000),
  litresLost: z.number().min(0).default(0),
  cost: z.number().min(0).default(0),
  evidence: z.array(z.object({ label: z.string().trim().min(1).max(120), url: zUploadedFile() })).max(10).optional(),
});

export const ActOnIncident = z.discriminatedUnion("action", [
  z.object({ action: z.literal("resolve"), resolution: z.string().trim().min(3).max(2000) }),
  z.object({ action: z.literal("total_loss"), resolution: z.string().trim().min(3).max(2000) }),
  z.object({ action: z.literal("reopen"), resolution: z.string().trim().max(2000).optional() }),
  z.object({
    action: z.literal("claim"),
    claimStatus: z.enum(["NONE", "FILED", "SETTLED", "REJECTED"]),
    claimRef: z.string().trim().max(120).optional(),
    claimAmount: z.number().min(0).optional(),
    recoveredAmount: z.number().min(0).optional(),
  }),
]);

type Actor = { tenantId: string; userId: string };

async function tripSettings(tenantId: string, snapshot: unknown) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settingsJson: true } });
  return tripFleetSettings(snapshot, parseTenantSettings(tenant?.settingsJson).fleet);
}

export async function reportIncident(actor: Actor, transportId: string, input: z.infer<typeof ReportIncident>, now = new Date()) {
  const trip = await prisma.transport.findFirst({ where: { id: transportId, tenantId: actor.tenantId }, select: { id: true, status: true, createdAt: true, fleetSettingsSnapshot: true } });
  if (!trip) throw new DomainError(404, "not_found", "Transport not found.");
  if (trip.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "Incidents are reported on a trip in transit.");
  const occurredAt = new Date(input.occurredAt);
  if (occurredAt.getTime() > now.getTime() + 5 * 60_000) throw new DomainError(400, "validation_error", "That time is in the future.");

  if (input.litresLost > 0) {
    const available = await getAvailableVolume(prisma, trip.id);
    if (input.litresLost > available + 1e-3) {
      throw new DomainError(400, "invalid_volume", `Only ${available.toLocaleString("en-NG")} L is still on this truck.`);
    }
  }

  const settings = await tripSettings(actor.tenantId, trip.fleetSettingsSnapshot);
  const lossType = INCIDENT_LOSS_TYPE[input.type];
  const economicImpact = economicImpactForManualLossLog(lossType, settings);

  const incident = await prisma.$transaction(async (tx) => {
    const loss = input.litresLost > 0 || input.cost > 0
      ? await tx.transportLossLog.create({
          data: {
            tenantId: actor.tenantId,
            transportId: trip.id,
            lossType,
            lostQuantity: input.litresLost,
            expensesIncurred: input.cost,
            comment: `${INCIDENT_LABEL[input.type]}: ${input.description}`.slice(0, 2000),
            economicImpact,
            source: "MANUAL_LOG",
          },
        })
      : null;
    const row = await tx.tripIncident.create({
      data: {
        tenantId: actor.tenantId,
        transportId: trip.id,
        type: input.type,
        occurredAt,
        location: input.location || null,
        description: input.description,
        litresLost: input.litresLost,
        cost: input.cost,
        economicImpact: loss ? economicImpact : null,
        lossLogId: loss?.id ?? null,
        evidence: input.evidence ?? undefined,
        reportedById: actor.userId,
      },
    });
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "TripIncident", aggregateId: row.id, action: "report", fromState: null, toState: "OPEN", actorId: actor.userId });
    return row;
  });
  if (incident.lossLogId) await recomputeTransportLoss(prisma, trip.id, settings);
  return incident;
}

export async function actOnIncident(actor: Actor, incidentId: string, input: z.infer<typeof ActOnIncident>, now = new Date()) {
  const incident = await prisma.tripIncident.findFirst({
    where: { id: incidentId, tenantId: actor.tenantId },
    include: { transport: { select: { id: true, status: true, orderId: true } } },
  });
  if (!incident) throw new DomainError(404, "not_found", "Incident not found.");

  if (input.action === "claim") {
    if (input.claimStatus === "SETTLED" && input.recoveredAmount === undefined && incident.recoveredAmount === null) {
      throw new DomainError(400, "validation_error", "Enter the amount recovered when the claim is settled.");
    }
    const claimed = await prisma.tripIncident.update({
      where: { id: incident.id },
      data: {
        claimStatus: input.claimStatus as InsuranceClaimStatus,
        ...(input.claimRef !== undefined && { claimRef: input.claimRef || null }),
        ...(input.claimAmount !== undefined && { claimAmount: input.claimAmount }),
        ...(input.recoveredAmount !== undefined && { recoveredAmount: input.recoveredAmount }),
      },
    });
    // FLT-006 follow-up: what the insurer paid goes to the ledger (and comes off it if the claim is moved off SETTLED).
    await postIncidentRecoveryQuietly(actor.tenantId, incident.id, actor.userId);
    return claimed;
  }

  const to = incidentMachine.next(incident.status, input.action);
  if (input.action === "total_loss") tripMachine.next(incident.transport.status, "lose");

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.tripIncident.update({
      where: { id: incident.id },
      data: {
        status: to,
        resolution: input.resolution ?? incident.resolution,
        ...(to === "OPEN" ? { resolvedAt: null, resolvedById: null } : { resolvedAt: now, resolvedById: actor.userId }),
      },
    });
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "TripIncident", aggregateId: row.id, action: input.action, fromState: incident.status, toState: to, actorId: actor.userId, reason: input.resolution ?? null });
    if (input.action === "total_loss") {
      await tx.transport.update({ where: { id: incident.transport.id }, data: { status: "LOSS", ...statusStamps("LOSS", now) } });
      await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "Transport", aggregateId: incident.transport.id, action: "lose", fromState: incident.transport.status, toState: "LOSS", actorId: actor.userId, reason: `Incident: ${input.resolution}` });
    }
    return row;
  });
  if (input.action === "total_loss") await syncOrderStatus(incident.transport.orderId);
  return updated;
}

/** FLT-006: a trip's incidents, newest first. */
export async function listTripIncidents(tenantId: string, transportId: string) {
  return prisma.tripIncident.findMany({ where: { tenantId, transportId }, orderBy: { occurredAt: "desc" } });
}
