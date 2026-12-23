import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DemoRequestUpdate, getDemoRequest, updateDemoRequest } from "@/lib/platform/demo-requests";

export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ params }) => getDemoRequest(params.id),
});

export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: DemoRequestUpdate,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    const { existing, updated } = await updateDemoRequest(id, body);
    await audit({
      actorType: "PLATFORM_USER", actorId: actor.userId,
      action: "demo_request.update", tenantId: null,
      targetType: "DemoRequest", targetId: id,
      before: { status: existing.status },
      after: { status: updated.status },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { demoRequest: updated };
  },
});
