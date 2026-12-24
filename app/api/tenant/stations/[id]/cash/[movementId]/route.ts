import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { decideCash } from "@/lib/station/cash";

const Body = z.object({ action: z.enum(["confirm", "dispute", "void"]), note: z.string().trim().max(500).optional().nullable() });

/** STN-008: confirm or dispute a lodgement against the bank, or void a wrong entry. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const m = await decideCash(actor, params.movementId, body.action, body.note);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `cash.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "CashMovement",
      targetId: m.id,
      after: { status: m.status, note: body.note ?? null } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return m;
  },
});
