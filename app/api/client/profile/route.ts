import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

const PatchBody = z.object({
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  phone: z.string().max(40).optional(),
  displayName: z.string().min(1).max(200),
});

/** The account's contact details and display name. */
export const PATCH = defineRoute({
  auth: { kind: "client", can: "account" },
  body: PatchBody,
  handler: async ({ actor, body, meta }) => {
    const updated = await clientPortalRepo(tenantScope(), actor.clientId).updateProfile(body);
    await audit({
      actorType: "CLIENT",
      actorId: actor.clientId,
      action: "client.profile_update",
      tenantId: actor.tenantId,
      targetType: "Client",
      targetId: actor.clientId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { client: { id: updated.id, profileJson: updated.profileJson } };
  },
});
