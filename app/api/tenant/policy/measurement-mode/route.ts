import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { changeMeasurementMode, dualRunReport, nextMode } from "@/lib/station/measurement-mode";

/** STN-010: the dual-run report (dips vs meters per station and product) and whether the next mode is open. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  query: z.object({ days: z.coerce.number().int().min(7).max(90).optional() }),
  handler: async ({ actor, query }) => {
    const report = await dualRunReport(actor.tenantId, { days: query.days });
    return { ...report, next: nextMode(report.mode), canChange: actor.isOwner };
  },
});

/**
 * STN-010: change the measurement mode (owner), for the business or, with
 * `stationId`, one station (`mode: "DEFAULT"` puts it back on the business
 * setting). Forward one step on evidence, or with a written override.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change how stock is measured." },
  body: z.object({
    mode: z.enum(["DIP", "HYBRID", "METER", "DEFAULT"]),
    stationId: z.string().min(1).optional(),
    overrideReason: z.string().trim().max(500).optional(),
  }),
  handler: async ({ actor, body, meta }) => {
    const result = await changeMeasurementMode({ tenantId: actor.tenantId, userId: actor.userId, isOwner: actor.isOwner, mode: body.mode, stationId: body.stationId, overrideReason: body.overrideReason });
    if (!result.changed) return { mode: result.mode, version: result.version, changed: false };
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "tenant.measurement_mode",
      targetType: body.stationId ? "Station" : "TenantPolicy",
      targetId: body.stationId ?? result.policyId,
      before: { measurementMode: result.from, ...(body.stationId ? { stationId: body.stationId } : {}) },
      after: { measurementMode: result.mode, ...(body.stationId ? { stationId: body.stationId, followsBusiness: body.mode === "DEFAULT" } : {}), overridden: result.overridden, reason: body.overrideReason ?? null, policyVersion: result.version },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { mode: result.mode, version: result.version, changed: true, overridden: result.overridden };
  },
});
