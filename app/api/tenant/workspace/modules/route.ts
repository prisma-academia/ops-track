import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { enableWorkspaceModule, workspaceModules } from "@/lib/tenant/modules";

/**
 * Q21: the workspace's modules (on / included but off / locked by the plan),
 * and the owner switching on a module the plan includes.
 */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => ({ modules: await workspaceModules(actor.tenantId), canEnable: actor.isOwner }),
});

export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can switch modules on." },
  rateLimit: { name: "workspace-module-enable", limit: 10, windowSeconds: 15 * 60 },
  body: z.object({ module: z.enum(["STATION", "FLEET"]) }),
  handler: async ({ actor, body, meta }) => {
    const result = await enableWorkspaceModule(actor.tenantId, body.module);
    if (result.changed) {
      await audit({
        actorType: "TENANT_USER",
        actorId: actor.userId,
        tenantId: actor.tenantId,
        action: "workspace.module.enable",
        targetType: "Tenant",
        targetId: actor.tenantId,
        before: { activeModules: result.before },
        after: { activeModules: result.after, module: body.module },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    return { module: body.module, changed: result.changed, modules: await workspaceModules(actor.tenantId) };
  },
});
