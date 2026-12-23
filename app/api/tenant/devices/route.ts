import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { listDevices } from "@/lib/auth/devices";

/** ID-003: devices signed in as you; owners may look at any staff member's (`?userId=`). */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  query: z.object({ userId: z.string().optional() }),
  handler: async ({ actor, query }) => {
    const userId = query.userId ?? actor.userId;
    if (userId !== actor.userId) {
      if (!actor.isOwner) throw new DomainError(403, "forbidden", "Only the business owner can see other people's devices.");
      if (!(await prisma.tenantUser.findFirst({ where: { id: userId, tenantId: actor.tenantId }, select: { id: true } }))) throw new DomainError(404, "not_found", "User not found.");
    }
    return { devices: await listDevices("TENANT", userId) };
  },
});
