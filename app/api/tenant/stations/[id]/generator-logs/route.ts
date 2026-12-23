import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { GeneratorLogInput, recordGeneratorLog } from "@/lib/station/generators";

/**
 * STN-013: log a generator run (start one now, or a finished run with its
 * times), a refuel (litres, cost, optionally the expense that paid for it)
 * or an hour-meter reading.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: GeneratorLogInput,
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const log = await recordGeneratorLog(actor, params.id, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: `generator.${log.kind.toLowerCase()}_logged`,
      targetType: "GeneratorLog",
      targetId: log.id,
      after: { generatorId: log.generatorId, kind: log.kind, hours: log.hours === null ? null : Number(log.hours), litres: log.litres === null ? null : Number(log.litres), amount: log.amount === null ? null : Number(log.amount), expenseId: log.expenseId },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { log: { id: log.id, kind: log.kind, running: log.kind === "RUN" && !log.endedAt, hours: log.hours === null ? null : Number(log.hours) } };
  },
});
