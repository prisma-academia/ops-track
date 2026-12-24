import { z } from "zod";
import { releaseSettlementForReopen } from "@/lib/fleet/settlement";
import { assertAssignable } from "@/lib/fleet/dispatch";
import { recordTransition } from "@/lib/state/machine";
import { statusStamps, tripAction, tripFleetSettings } from "@/lib/fleet/trip";
import { syncOrderStatus } from "@/lib/fleet/order-status";
import { assertOrderNotClosed } from "@/lib/fleet/order-closed";

import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertOrderLinkCapacity, asOrderLookupClient } from "@/lib/fleet/transport-order";
import { PRODUCT_LOSS_TYPE_VALUES, isNotesRequiredForLossType } from "@/lib/fleet/loss-types";
import { deliveryShortfall } from "@/lib/fleet/transport-volume";
import { isCompleteTransportLoadLoss } from "@/lib/fleet/transport-loss";
import { economicImpactForManualLossLog } from "@/lib/fleet/loss-attribution";
import { parseTenantSettings } from "@/lib/tenant/settings";

const UpdateTransportSchema = z.object({
  orderId: z.string().nullable().optional(),
  litersDelivered: z.number().min(0).optional(),
  addMaintenanceCost: z.number().min(0).optional(),
  addLitersLost: z.number().min(0).optional(),
  addDeposit: z.number().min(0).optional(),
  status: z.enum(["IN_TRANSIT", "COMPLETED", "CANCELLED", "LOSS"]).optional(),
  lossLog: z.object({
    lossType: z.enum(PRODUCT_LOSS_TYPE_VALUES),
    lostQuantity: z.number().positive(),
    expensesIncurred: z.number().min(0),
    comment: z.string().optional()
  }).optional(),
});

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key, "FLEET");

    const transport = await prisma.transport.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: {
        order: true,
        transporter: true,
        truck: true,
        driver: true,
        deliveries: {
          include: {
            customer: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!transport) throw new DomainError(404, "not_found", "Transport not found.");
    return ok({ transport });
  } catch (e) {
    return handleError(e);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key, "FLEET");
    const body = UpdateTransportSchema.parse(await request.json());
    const meta = requestMeta(request);

    const existing = await prisma.transport.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: { deliveries: true },
    });
    if (!existing) throw new DomainError(404, "not_found", "Transport not found.");
    // FLT-001: trips of a Closed order are locked, and a trip can't be moved onto one.
    await assertOrderNotClosed(actor.tenantId, existing.orderId);
    if (body.orderId && body.orderId !== existing.orderId) await assertOrderNotClosed(actor.tenantId, body.orderId);

    // FLT-002: status moves only along the trip machine (409 invalid_transition).
    const requestedAction = tripAction(existing.status, body.status);
    if (requestedAction === "cancel" && existing.deliveries.some((d) => Number(d.litersDespatched) - Number(d.litersReturned) > 0)) {
      throw new DomainError(409, "trip_has_drops", "This trip already has drops. Delete or return them before cancelling it.");
    }
    // FLT-003: reopening puts the truck and driver back on the road; they must be free.
    if (requestedAction === "reopen") {
      // FLT-005: an approved settlement freezes the trip; a draft one is discarded.
      await releaseSettlementForReopen(existing.id);
      await assertAssignable(prisma, actor.tenantId, [{ truckId: existing.truckId, driverId: existing.driverId, litersCarried: 0, isOneTime: existing.isOneTime }], { excludeTransportId: existing.id });
    }

    if (body.orderId !== undefined && body.orderId !== existing.orderId) {
      if (body.orderId) {
        await assertOrderLinkCapacity(
          asOrderLookupClient(prisma),
          actor.tenantId,
          body.orderId,
          Number(existing.litersCarried),
          existing.id
        );
      }
    }

    if (body.lossLog) {
      if (isNotesRequiredForLossType(body.lossLog.lossType) && !body.lossLog.comment?.trim()) {
        throw new DomainError(400, "invalid_input", "Please describe what happened.");
      }

      const loggedLost = await prisma.transportLossLog.aggregate({
        where: { transportId: existing.id, tenantId: actor.tenantId },
        _sum: { lostQuantity: true },
      });
      const lostSoFar = Number(loggedLost._sum.lostQuantity ?? 0);
      const totalDespatched = (existing.deliveries || []).reduce(
        (sum, d) => sum + Number(d.litersDespatched || 0),
        0
      );
      const loadedVolume = Math.max(Number(existing.litersCarried), totalDespatched);
      if (lostSoFar + body.lossLog.lostQuantity > loadedVolume + 0.001) {
        throw new DomainError(
          400,
          "invalid_input",
          `Lost quantity cannot exceed the ${loadedVolume.toLocaleString()} L loaded on this trip.`
        );
      }
    }

    let finalLitersDelivered = body.litersDelivered ?? (existing.litersDelivered ? Number(existing.litersDelivered) : undefined);

    if (body.status === "COMPLETED" && existing.status !== "COMPLETED") {
      const deliveries = await prisma.delivery.findMany({
        where: { transportId: existing.id, tenantId: actor.tenantId },
        include: { waybillAllocations: true }
      });

      let sumReceived = 0;
      let allAllocationsCompleted = true;
      let hasAllocations = false;

      for (const delivery of deliveries) {
        for (const alloc of delivery.waybillAllocations) {
          hasAllocations = true;
          sumReceived += Number(alloc.litersReceived ?? 0);
          if (alloc.status !== "COMPLETED" && alloc.status !== "CANCELLED") {
            allAllocationsCompleted = false;
          }
        }
      }

      if (hasAllocations) {
        if (!allAllocationsCompleted) {
          throw new DomainError(400, "invalid_state", "All associated waybills must be COMPLETED or CANCELLED before completing this transport.");
        }
        
        // Reconcile the delivered volume based on actual received at stations
        finalLitersDelivered = sumReceived;
      }
    }

    // Calculate financials (loss is derived from logs + delivery shortfalls, never from client-sent totals)
    const ratePerLiter = Number(existing.ratePerLiter);
    const litersCarried = Number(existing.litersCarried);
    const baseRate = ratePerLiter * litersCarried;

    const currentMaintenance = Number(existing.maintenanceCost) + (body.addMaintenanceCost ?? 0);

    const loggedBefore = await prisma.transportLossLog.aggregate({
      where: { transportId: existing.id, tenantId: actor.tenantId },
      _sum: { lostQuantity: true },
    });
    const loggedLostTotal = Number(loggedBefore._sum.lostQuantity ?? 0) + (body.lossLog?.lostQuantity ?? 0);

    let finalStatus = body.status ?? existing.status;

    const totalDespatchedForLoss = (existing.deliveries || []).reduce(
      (sum, d) => sum + Number(d.litersDespatched || 0),
      0
    );
    const loadedForLoss = Math.max(litersCarried, totalDespatchedForLoss);
    const distributedForLoss = (existing.deliveries || []).reduce(
      (sum, d) =>
        sum +
        Math.max(
          0,
          Number(d.litersDespatched || 0) - Number(d.litersReturned || 0)
        ),
      0
    );

    if (
      isCompleteTransportLoadLoss({
        litersCarried,
        effectiveLoadedVolume: loadedForLoss,
        distributedVolume: distributedForLoss,
        loggedLostVolume: loggedLostTotal,
      })
    ) {
      if (finalStatus === "COMPLETED" || body.lossLog) {
        finalStatus = "LOSS";
      }
    }

    const isFinal =
      finalStatus === "COMPLETED" || finalStatus === "CANCELLED" || finalStatus === "LOSS";

    const alreadyFinal =
      existing.status === "COMPLETED" ||
      existing.status === "CANCELLED" ||
      existing.status === "LOSS";

    // Open trips still add delivery shortfalls into the stored loss figures.
    // Closing a trip without a new loss log keeps the receive-time deduction
    // (supplier credit or transporter landed-cost charge) instead of rewriting it.
    const shortfallAll = isFinal
      ? 0
      : existing.deliveries.reduce((s, d) => s + deliveryShortfall(d), 0);
    const shortfallCharged = isFinal
      ? 0
      : existing.deliveries.reduce((s, d) => s + (d.shortageDeducted === false ? 0 : deliveryShortfall(d)), 0);

    const keepStored =
      (!alreadyFinal && isFinal && !body.lossLog && body.addMaintenanceCost === undefined) ||
      (alreadyFinal && !body.lossLog && body.addMaintenanceCost === undefined);

    const currentLitersLost = keepStored ? Number(existing.litersLost) : loggedLostTotal + shortfallAll;
    const totalDeduction = keepStored
      ? Number(existing.totalDeduction)
      : (loggedLostTotal + shortfallCharged) * ratePerLiter + currentMaintenance;
    const netTransportFeePaid = keepStored
      ? Number(existing.netTransportFeePaid)
      : Math.max(0, baseRate - totalDeduction);

    const tenantRecord = await prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true },
    });
    // FLT-002: settle under the settings the trip was dispatched with.
    const fleetSettings = tripFleetSettings(existing.fleetSettingsSnapshot, parseTenantSettings(tenantRecord?.settingsJson).fleet);
    const statusChanged = finalStatus !== existing.status;
    const now = new Date();

    const transport = await prisma.transport.update({
      where: { id },
      data: {
        ...(body.orderId !== undefined && { orderId: body.orderId }),
        ...(finalLitersDelivered !== undefined && { litersDelivered: finalLitersDelivered }),
        maintenanceCost: currentMaintenance,
        litersLost: currentLitersLost,
        totalDeduction,
        netTransportFeePaid,
        ...((body.status !== undefined || (body.lossLog && finalStatus === "LOSS")) && {
          status: finalStatus,
        }),
        ...(statusChanged && statusStamps(finalStatus, now)),
        ...(body.lossLog && {
          lossLogs: {
            create: {
              tenantId: actor.tenantId,
              lossType: body.lossLog.lossType,
              lostQuantity: body.lossLog.lostQuantity,
              expensesIncurred: body.lossLog.expensesIncurred,
              comment: body.lossLog.comment ? body.lossLog.comment.replace(/[\u20A6]/g, "NGN ") : null,
              economicImpact: economicImpactForManualLossLog(
                body.lossLog.lossType,
                fleetSettings
              ),
              source: "MANUAL_LOG",
            }
          }
        })
      },
      include: {
        transporter: { select: { id: true, name: true } },
        truck: { select: { id: true, name: true } },
        driver: { select: { id: true, firstName: true, lastName: true } },
      },
    });

    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "transport.update",
      tenantId: actor.tenantId,
      targetType: "Transport",
      targetId: transport.id,
      before: { status: existing.status } as object,
      after: { status: transport.status, netTransportFeePaid: transport.netTransportFeePaid.toString() } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    if (statusChanged) {
      await recordTransition(prisma, {
        tenantId: actor.tenantId,
        aggregateType: "Transport",
        aggregateId: existing.id,
        action: finalStatus === "LOSS" ? "lose" : (requestedAction ?? "update"),
        fromState: existing.status,
        toState: finalStatus,
        actorId: actor.userId,
      });
    }

    // FLT-001: order status follows its trips and payments.
    await syncOrderStatus(existing.orderId);
    if (body.orderId && body.orderId !== existing.orderId) await syncOrderStatus(body.orderId);
    return ok({ transport });
  } catch (e) {
    return handleError(e);
  }
}
