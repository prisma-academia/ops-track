import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { listExports, requestExport } from "@/lib/tenant/export";

const OWNER_ONLY = "Only the workspace owner can export the workspace.";

/** BIL-011: the owner's recent workspace exports (newest first). */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: OWNER_ONLY },
  handler: async ({ actor }) => ({ exports: await listExports(actor.tenantId) }),
});

/** BIL-011: ask for a full export; the worker builds it and e-mails a download link. Works in every billing state. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: OWNER_ONLY },
  status: 202,
  handler: async ({ actor, meta }) => {
    const e = await requestExport(actor.tenantId, actor.userId);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "workspace.export.request", targetType: "WorkspaceExport", targetId: e.id, ip: meta.ip, userAgent: meta.userAgent });
    return { export: e };
  },
});
