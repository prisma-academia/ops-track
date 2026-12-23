import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { deleteGeneratorLog, stopGeneratorRun, StopRunInput } from "@/lib/station/generators";

/** STN-013: stop a generator run that is going (closing hour meter optional). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: StopRunInput,
  handler: async ({ actor, body, params, meta }) => {
    const log = await stopGeneratorRun(actor, params.id, params.logId, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "generator.run_stopped", targetType: "GeneratorLog", targetId: log.id, after: { hours: Number(log.hours), fromMeter: log.hoursFromMeter }, ip: meta.ip, userAgent: meta.userAgent });
    return { log: { id: log.id, hours: Number(log.hours), hoursFromMeter: log.hoursFromMeter } };
  },
});

/** STN-013: remove a wrong power-log entry (managers; audited with what it said). */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  handler: async ({ actor, params, meta }) => {
    const log = await deleteGeneratorLog(actor, params.id, params.logId);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "generator.log_deleted",
      targetType: "GeneratorLog",
      targetId: log.id,
      before: { generatorId: log.generatorId, kind: log.kind, startedAt: log.startedAt, endedAt: log.endedAt, hours: log.hours === null ? null : Number(log.hours), litres: log.litres === null ? null : Number(log.litres), amount: log.amount === null ? null : Number(log.amount) },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { deleted: true };
  },
});
