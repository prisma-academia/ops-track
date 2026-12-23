import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { createHandover, handoverBoard } from "@/lib/station/handover";

/** STN-009: expected cash in the tills, who can take over, the station's open exceptions and recent handovers. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => handoverBoard(actor, params.id),
});

/** STN-009: hand the station over (cash counted + open issues); the receiver accepts or disputes. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: z.object({
    toUserId: z.string().min(1),
    cashCounted: z.coerce.number().min(0).max(1_000_000_000),
    issues: z.array(z.string().trim().max(300)).max(20).optional(),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const h = await createHandover(actor, params.id, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "shift_handover.created", targetType: "ShiftHandover", targetId: h.id, after: { toUserId: h.toUserId, cashCounted: body.cashCounted, difference: Number(h.difference), flagged: h.flagged }, ip: meta.ip, userAgent: meta.userAgent });
    return { handover: { id: h.id, status: h.status, difference: Number(h.difference), flagged: h.flagged } };
  },
});
