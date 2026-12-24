import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { actOnPeriod, periodState } from "@/lib/finance/periods";

/** FIN-005: a month's close state and checklist. */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor, params }) => periodState(actor.tenantId, params.period),
});

/** FIN-005: start, cancel, finish or reopen a month's close; returns the new state. */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  body: z.object({ action: z.enum(["start_close", "cancel_close", "close", "reopen"]), reason: z.string().max(500).optional(), version: z.number().int().optional() }),
  handler: async ({ actor, params, body, meta }) => {
    const row = await actOnPeriod(actor, params.period, body.action, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: `period.${body.action}`, tenantId: actor.tenantId, targetType: "AccountingPeriod", targetId: row.id, after: { period: params.period, status: row.status, reason: body.reason ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return periodState(actor.tenantId, params.period);
  },
});
