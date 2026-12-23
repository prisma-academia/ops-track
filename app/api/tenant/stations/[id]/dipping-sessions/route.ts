import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertDayEditable } from "@/lib/station/day";
import { checkAndCreateVarianceTicket } from "@/lib/variance";
import { requiresOpeningGapConfirmation } from "@/lib/dipping/expected-opening";
import { fetchExpectedOpeningForNewSession } from "@/lib/dipping/session-context";
import { findPriceAt, pricesMatch } from "@/lib/pricing/current-price";
import { isPriceAdmin, setPriceInline } from "@/lib/pricing/price-service";
import { litresFromEntry } from "@/lib/station/strapping-service";
import { recordReading } from "@/lib/station/tank-readings";
import { getTenantPolicy } from "@/lib/tenant/policy";

const OpenSessionSchema = z.object({
  clientId: z.string().optional(),
  tankId: z.string().min(1),
  /** Litres, or (STN-002) the dip in cm with the tank's strapping chart. */
  openingLiters: z.coerce.number().nonnegative().optional(),
  dipCm: z.coerce.number().nonnegative().max(2000).optional(),
  waterCm: z.coerce.number().nonnegative().max(2000).optional(),
  temperatureC: z.coerce.number().min(-10).max(60).optional(),
  pricePerLiter: z.coerce.number().positive(),
  confirmedOpeningGap: z.boolean().optional(),
}).refine((b) => b.openingLiters !== undefined || b.dipCm !== undefined, { message: "Enter the opening dip in litres or in centimetres.", path: ["openingLiters"] });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_DIPPINGS_WRITE.key, "STATION");
    const body = OpenSessionSchema.parse(await request.json());
    const meta = requestMeta(request);

    // Verify station
    const station = await prisma.station.findUnique({ where: { id: stationId } });
    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    // Verify tank
    const tank = await prisma.tank.findUnique({ where: { id: body.tankId } });
    if (!tank || tank.stationId !== stationId || tank.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Tank not found.");
    }
    // STN-001: no changes to a date whose station day is submitted or later.
    await assertDayEditable(actor.tenantId, stationId, new Date());

    // STN-002: a dip in cm becomes litres through the tank's strapping chart (water removed).
    const entry = await litresFromEntry({ tenantId: actor.tenantId, tankId: tank.id, product: tank.productType, liters: body.openingLiters, dipCm: body.dipCm, waterCm: body.waterCm, temperatureC: body.temperatureC });
    const openingLiters = entry.liters;

    // Check if there is already an open session
    const activeSession = await prisma.dippingSession.findFirst({
      where: {
        tankId: body.tankId,
        status: "OPEN",
      },
    });

    if (activeSession) {
      throw new DomainError(400, "active_session_exists", "Cannot open a new session while one is already active.");
    }

    // Validate that no active/ongoing shifts are running
    const activeShifts = await prisma.shiftLog.findMany({
      where: {
        closingMeter: null,
        nozzle: { pump: { tankId: body.tankId } },
      },
    });

    if (activeShifts.length > 0) {
      throw new DomainError(400, "active_shifts_running", "Cannot record dipping: Active shifts must be closed first.");
    }

    // Block dipping session if there are unapproved sales logs from the previous dipping session
    const lastSessionForBlock = await prisma.dippingSession.findFirst({
      where: { tankId: body.tankId, tenantId: actor.tenantId },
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
        throw new DomainError(
          400,
          "pending_sales_exists",
          "Cannot open a new dipping session: There are unapproved or rejected sales from the previous session. Please approve or resolve them first."
        );
      }
    }

    const { expected: varianceExpected } = await fetchExpectedOpeningForNewSession(
      prisma,
      body.tankId,
      actor.tenantId,
    );
    const shouldCheckVariance = varianceExpected != null;

    if (
      varianceExpected != null &&
      requiresOpeningGapConfirmation(varianceExpected, openingLiters) &&
      body.confirmedOpeningGap !== true
    ) {
      const gap = Math.abs(varianceExpected - openingLiters);
      throw new DomainError(
        400,
        "opening_gap_unconfirmed",
        `Opening is ${openingLiters.toLocaleString()} L but the last closing was ${varianceExpected.toLocaleString()} L (${gap.toLocaleString()} L difference). Confirm the stick reading on the device before saving.`,
      );
    }

    const openingGapConfirmed =
      varianceExpected != null &&
      requiresOpeningGapConfirmation(varianceExpected, openingLiters) &&
      body.confirmedOpeningGap === true;

    // Check if unresolved variance tickets block this operation
    const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId } });
    const settings = (tenant?.settingsJson as Record<string, unknown>) || {};
    const blockOnVariance = settings.blockOnUnresolvedVariance === true;

    if (blockOnVariance) {
      const unresolvedVariance = await prisma.ticket.findFirst({
        where: {
          tenantId: actor.tenantId,
          category: "INVENTORY_VARIANCE",
          status: { in: ["OPEN", "PENDING_APPROVAL"] },
          varianceLog: {
            tankId: body.tankId,
          }
        },
      });
      if (unresolvedVariance) {
        throw new DomainError(400, "unresolved_variance", "Cannot open session: There is an unresolved variance ticket for this tank.");
      }
    }

    // SEC-008: the session locks the station's configured price. Opening a
    // session never changes the price unless the actor may manage prices
    // (web permission, not a mobile equivalence).
    const current = await findPriceAt(prisma, {
      tenantId: actor.tenantId,
      stationId,
      productType: tank.productType,
    });
    const canSetPrice = isPriceAdmin(actor);
    const priceChanged = !current || !pricesMatch(current.pricePerLiter, body.pricePerLiter);
    if (priceChanged && !canSetPrice) {
      throw new DomainError(
        409,
        current ? "price_changed" : "price_control_missing",
        current
          ? `The price for ${tank.productType} is ₦${current.pricePerLiter.toLocaleString("en-NG")}/L. Refresh and open the session with the current price.`
          : `No selling price is configured for ${tank.productType} at this station. Ask a manager to set it in Price Control.`,
      );
    }
    const sessionPrice = priceChanged ? body.pricePerLiter : current!.pricePerLiter;
    // PRC-001: a price admin's new price goes through the price service (a big jump waits for approval: 409).
    if (priceChanged) {
      await setPriceInline(actor, { stationId, productType: tank.productType, pricePerLiter: sessionPrice }, "SESSION_OPEN", prisma);
    }

    const { timezone } = await getTenantPolicy(actor.tenantId);
    const session = await prisma.$transaction(async (tx) => {
      // Check if session with client ID already exists
      let existingSession = null;
      if (body.clientId) {
        existingSession = await tx.dippingSession.findUnique({
          where: { id: body.clientId },
        });
      }

      if (existingSession) {
        return existingSession;
      }

      // Create session
      const newSession = await tx.dippingSession.create({
        data: {
          id: body.clientId || undefined,
          tenantId: actor.tenantId,
          stationId,
          tankId: body.tankId,
          openingLiters: openingLiters,
          pricePerLiter: sessionPrice,
          status: "OPEN",
          openingGapConfirmed,
        },
      });

      // STN-002: the opening reading on the day's tank sheet.
      await recordReading(tx, {
        tenantId: actor.tenantId,
        stationId,
        tankId: body.tankId,
        kind: "OPENING",
        sourceType: "DippingSession",
        sourceId: newSession.id,
        liters: openingLiters,
        measured: entry.measured,
        recordedById: actor.userId,
        recordedAt: newSession.openedAt,
        timeZone: timezone,
      });

      if (shouldCheckVariance && varianceExpected != null) {
        await checkAndCreateVarianceTicket({
          tenantId: actor.tenantId,
          stationId,
          raisedById: actor.userId,
          varianceType: "TANK_DIPPING",
          expectedVolume: varianceExpected,
          actualVolume: openingLiters,
          tankId: body.tankId,
          referenceNumber: tank.name, // Use tank name for reference
          tx,
        });
      }

      return newSession;
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "dipping_session.open",
      tenantId: actor.tenantId,
      targetType: "DippingSession",
      targetId: session.id,
      after: { tankId: body.tankId, openingLiters, ...(entry.measured ? { dipCm: entry.measured.dipCm, liters15: entry.measured.liters15, chartVersion: entry.measured.chartVersion } : {}), price: sessionPrice, priceChanged } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ session });
  } catch (e) {
    return handleError(e);
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_DIPPINGS_READ.key, "STATION");

    const sessions = await prisma.dippingSession.findMany({
      where: { stationId, tenantId: actor.tenantId },
      include: {
        closings: { orderBy: { recordedAt: "desc" } },
        tank: true,
      },
      orderBy: { openedAt: "desc" },
    });

    return ok({ sessions });
  } catch (e) {
    return handleError(e);
  }
}
