import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { decideHandover } from "@/lib/station/handover";

/** STN-009: the incoming supervisor accepts (optionally with their own count) or disputes; the outgoing one may cancel while pending. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  body: z.object({
    action: z.enum(["accept", "dispute", "cancel"]),
    receiverCount: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  handler: async ({ actor, body, params, meta }) => {
    const result = await decideHandover(actor, params.handoverId, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: `shift_handover.${body.action}`, targetType: "ShiftHandover", targetId: params.handoverId, after: { status: result.status, receiverCount: body.receiverCount ?? null, note: body.note ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return { handover: { id: result.id, status: result.status } };
  },
});
