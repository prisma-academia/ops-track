import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { deleteTenantNote, NotePatch, updateTenantNote } from "@/lib/platform/notes";

/** CON-003: change a note's words, kind or pin (its author or an owner). Audited with before and after. */
export const PATCH = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  body: NotePatch,
  handler: async ({ actor, params, body, meta }) => {
    const result = await updateTenantNote(params.id, params.noteId, body, actor);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "tenant.note.update", targetType: "PlatformNote", targetId: params.noteId, before: result.before, after: { workspaceId: params.id, ...result.after }, ip: meta.ip, userAgent: meta.userAgent });
    return { ok: true };
  },
});

/** CON-003: remove a note (kept for the audit trail, hidden from the timeline). */
export const DELETE = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ actor, params, meta }) => {
    const result = await deleteTenantNote(params.id, params.noteId, actor);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "tenant.note.delete", targetType: "PlatformNote", targetId: result.id, before: { workspaceId: params.id, kind: result.kind }, ip: meta.ip, userAgent: meta.userAgent });
    return { ok: true };
  },
});
