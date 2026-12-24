import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { closePromise } from "@/lib/finance/collection-notes";

/** FIN-003: close an open promise to pay by hand: kept, broken, or withdrawn (CANCELLED). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({ status: z.enum(["KEPT", "BROKEN", "CANCELLED"]) }),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const result = await closePromise(actor, id, body.status);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "collection_note.promise_close", targetType: "CollectionNote", targetId: id,
      after: { status: body.status, paidSincePromise: result.paidSincePromise }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return result;
  },
});
