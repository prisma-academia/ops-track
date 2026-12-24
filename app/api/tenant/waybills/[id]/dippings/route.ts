import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import { recomputeTransportLoss } from "@/lib/fleet/transport-volume";
import { checkAndCreateVarianceTicket } from "@/lib/variance";
import { matchReceipt } from "@/lib/receiving/three-way-match";
import { idempotent } from "@/lib/api/idempotency";
import { DischargeCmFields, dischargeLitres, type DischargeLitres } from "@/lib/dipping/discharge-cm";
const CreateWaybillDippingSchema = z.object({
  dippings: z.array(z.object({
    tankId: z.string().min(1),
    // STN-002: litres as read, or the dips in cm (with water) through the tank's strapping chart.
    beforeLiters: z.coerce.number().nonnegative().optional().nullable(),
    afterLiters: z.coerce.number().nonnegative().optional().nullable(),
    ...DischargeCmFields,
    observations: z.string().optional().nullable(),
    // Q24: product temperature at the discharge dip (°C) and density at 15 °C (kg/m³), both optional.
    temperatureC: z.coerce.number().min(-10).max(60).optional().nullable(),
    density15: z.coerce.number().min(653).max(1075).optional().nullable(),
  })).optional().default([]),
  completeWithShortage: z.boolean().optional().default(false),
});

async function postHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: waybillAllocationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_WAYBILLS_WRITE.key, "STATION");
    const body = CreateWaybillDippingSchema.parse(await request.json());
    const meta = requestMeta(request);

    const allocation = await prisma.waybillAllocation.findUnique({
      where: { id: waybillAllocationId },
      include: { waybill: true }
    });

    if (!allocation || allocation.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Waybill allocation not found.");
    }

    if (allocation.status !== "DELIVERED") {
      throw new DomainError(400, "invalid_status", "Waybill must be received/delivered before dipping.");
    }

    const uniqueTankIds = Array.from(new Set(body.dippings.map((d) => d.tankId)));
    const existingDipTanks = body.completeWithShortage
      ? await prisma.waybillDipping.findMany({
          where: { waybillAllocationId: allocation.id, tenantId: actor.tenantId },
          select: { tankId: true },
        })
      : [];
    const tankIdsToCheck = Array.from(new Set([
      ...uniqueTankIds,
      ...existingDipTanks.map((d) => d.tankId),
    ]));
    const tanks = await prisma.tank.findMany({
      where: { id: { in: tankIdsToCheck.length > 0 ? tankIdsToCheck : uniqueTankIds } },
    });

    if (body.dippings.length > 0) {
      const bodyTanks = tanks.filter((t) => uniqueTankIds.includes(t.id));
      if (bodyTanks.length !== uniqueTankIds.length || bodyTanks.some(t => t.stationId !== allocation.stationId || t.tenantId !== actor.tenantId)) {
        throw new DomainError(404, "not_found", "One or more tanks not found or belong to a different station.");
      }
    }
    // STN-002: dips entered in cm become the chart's net litres (water removed) before any check.
    const dips: (Omit<(typeof body.dippings)[number], "beforeLiters" | "afterLiters"> & { beforeLiters: number; afterLiters: number | null; measured: DischargeLitres["measured"] })[] = [];
    for (const dip of body.dippings) {
      const tank = tanks.find((t) => t.id === dip.tankId)!;
      const l = await dischargeLitres(actor.tenantId, tank, dip);
      dips.push({ ...dip, beforeLiters: l.beforeLiters, afterLiters: l.afterLiters, measured: l.measured });
    }

    // INV-002 (US-5.3): discharge is allowed while a tank's session is open; the receipt is
    // attributed to that session and counted in its sold-litres maths.
    const openSessions = await prisma.dippingSession.findMany({
      where: { tankId: { in: tankIdsToCheck }, tenantId: actor.tenantId, status: "OPEN" },
      select: { id: true, tankId: true },
    });
    const openSessionByTank = new Map(openSessions.map((o) => [o.tankId, o.id]));

    for (const tankId of tankIdsToCheck) {
      // With an open session the dips are the truth; the stored balance may lag behind unapproved sales.
      if (openSessionByTank.has(tankId)) continue;
      const lastSessionForBlock = await prisma.dippingSession.findFirst({
        where: { tankId, tenantId: actor.tenantId },
        orderBy: { openedAt: "desc" },
        include: { closings: true },
      });

      if (lastSessionForBlock && lastSessionForBlock.closings.length > 0) {
        const closingIds = lastSessionForBlock.closings.map(c => c.id);
        const pendingSales = await prisma.salesLog.findFirst({
          where: {
            dippingClosingId: { in: closingIds },
            status: { notIn: ["APPROVED"] },
          },
        });

        if (pendingSales) {
          const tank = tanks.find(t => t.id === tankId);
          throw new DomainError(
            400,
            "pending_sales_exists",
            `Cannot discharge into tank "${tank?.name ?? "selected tank"}": There are unapproved or rejected sales from its previous dipping session. Please approve or resolve them first. Remaining space does not include those sales.`
          );
        }
      }
    }

    // Validate capacity limits before entering transaction
    for (const dip of dips) {
      if (dip.afterLiters !== null && dip.afterLiters !== undefined) {
        if (dip.afterLiters <= dip.beforeLiters) {
          throw new DomainError(
            400,
            "invalid_liters",
            "After liters must be greater than before liters. A dip that does not raise the tank cannot be recorded."
          );
        }
        const tank = tanks.find(t => t.id === dip.tankId)!;
        if (dip.afterLiters > Number(tank.capacity)) {
          throw new DomainError(400, "capacity_exceeded", `After volume (${dip.afterLiters} L) exceeds tank "${tank.name}" capacity of ${Number(tank.capacity).toLocaleString()} L.`);
        }
        const netAdded = dip.afterLiters - dip.beforeLiters;
        if (netAdded > 0 && !openSessionByTank.has(dip.tankId)) {
          const newLevel = Number(tank.currentLiters) + netAdded;
          if (newLevel > Number(tank.capacity)) {
            throw new DomainError(400, "capacity_exceeded", `Discharged volume would push tank "${tank.name}" to ${newLevel.toLocaleString()} L, exceeding capacity of ${Number(tank.capacity).toLocaleString()} L.`);
          }
        }
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const createdDippings = [];
      let totalNetDischarged = 0;

      for (const dip of dips) {
        const dipping = await tx.waybillDipping.create({
          data: {
            tenantId: actor.tenantId,
            waybillId: allocation.waybillId,
            waybillAllocationId: allocation.id,
            tankId: dip.tankId,
            beforeLiters: dip.beforeLiters,
            afterLiters: dip.afterLiters ?? null,
            observations: dip.observations || null,
            temperatureC: dip.temperatureC ?? null,
            density15: dip.density15 ?? null,
            ...dip.measured,
            recordedById: actor.userId,
            dischargedAt: dip.afterLiters != null ? new Date() : null,
            sessionId: openSessionByTank.get(dip.tankId) ?? null,
          },
        });
        createdDippings.push(dipping);

        if (dip.afterLiters !== null && dip.afterLiters !== undefined) {
          const netAdded = Number(dip.afterLiters) - Number(dip.beforeLiters);
          totalNetDischarged += netAdded;

          // Update tank currentLiters explicitly to avoid Decimal increment issues
          if (netAdded !== 0) {
            const tank = await tx.tank.findUnique({ where: { id: dip.tankId } });
            if (tank) {
              await StockMovementService.recordDeliveryDrop(tx as any, {
                tenantId: actor.tenantId,
                stationId: allocation.stationId!,
                tankId: dip.tankId,
                productType: tank.productType,
                quantity: netAdded,
                referenceId: allocation.deliveryId || allocation.id,
                recordedById: actor.userId,
                notes: `Delivery drop from Waybill Allocation ${allocation.id}`,
              });
            }
          }
        }
      }

      const currentReceived = Number(allocation.litersReceived ?? 0) + totalNetDischarged;
      const shouldComplete = body.completeWithShortage === true;

      if (shouldComplete && currentReceived <= 0) {
        throw new DomainError(
          400,
          "invalid_liters",
          "Cannot complete this waybill until a discharge dip raises the tank level."
        );
      }

      const updateData: any = {};
      if (totalNetDischarged > 0 || dips.some(d => d.afterLiters !== null && d.afterLiters !== undefined)) {
        updateData.litersReceived = currentReceived;
      }
      if (shouldComplete) {
        updateData.status = "COMPLETED";
      }

      if (Object.keys(updateData).length > 0) {
        await tx.waybillAllocation.update({
          where: { id: waybillAllocationId },
          data: updateData,
        });
      }

      // Sync with corresponding Delivery unconditionally
      const matchingSale = allocation.deliveryId ? await tx.delivery.findUnique({
        where: { id: allocation.deliveryId }
      }) : null;

      if (matchingSale) {
        const totalExpectedAmount = currentReceived * Number(matchingSale.amountPerLiter);

        await tx.delivery.update({
          where: { id: matchingSale.id },
          data: {
            litersReceived: currentReceived,
            totalExpectedAmount,
          }
        });

        // Recalculate transport loss (open transports only; never overwrites logged losses)
        if (matchingSale.transportId) {
          await recomputeTransportLoss(tx, matchingSale.transportId);
        }
      }


      return { createdDippings, completed: shouldComplete, received: currentReceived, variance: Number(allocation.litersToDispense) - currentReceived };
    }, { timeout: 15000 });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "waybill_dipping.record",
      tenantId: actor.tenantId,
      targetType: "WaybillDipping",
      targetId: result.createdDippings[0]?.id || waybillAllocationId,
      after: {
        waybillAllocationId,
        waybillId: allocation.waybillId,
        dippingsCount: dips.length,
        dippings: dips,
        completed: result.completed,
        variance: result.variance,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    // INV-001: three-way match when the receipt completes from its dips (INV-002).
    // Only a shortage beyond the product's tolerance raises a ticket.
    let match: Awaited<ReturnType<typeof matchReceipt>> = null;
    if (result.completed) {
      match = await matchReceipt(actor.tenantId, allocation.id);
      if (match?.status === "DISPUTED" && match.chargeable > 0) {
        await checkAndCreateVarianceTicket({
          tenantId: actor.tenantId,
          stationId: allocation.stationId,
          raisedById: actor.userId,
          varianceType: "WAYBILL_DELIVERY",
          expectedVolume: Number(allocation.litersToDispense),
          // Q24: judged at 15 °C when the dips carried a temperature.
          actualVolume: match.snapshot.temperature.corrected ? match.snapshot.temperature.litres15 : result.received,
          waybillId: allocation.waybillId,
          referenceNumber: allocation.waybill.number,
        });
      }
    }
    return ok({ dippings: result.createdDippings, completed: result.completed, variance: result.variance, match: match ? { status: match.status, shortage: match.shortage, allowance: match.allowance, chargeable: match.chargeable, attribution: match.attribution, reasons: match.reasons, temperatureCorrected: match.snapshot.temperature.corrected, litres15: match.snapshot.temperature.litres15, observedLitres: match.snapshot.temperature.observedLitres } : null });
  } catch (e) {
    return handleError(e);
  }
}

/** UX-012: a discharge queued offline replays with its Idempotency-Key and is applied once (ARCH-007). */
export const POST = idempotent(postHandler);
