import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { createTenantNote, listTenantNotes, NoteInput } from "@/lib/platform/notes";

/** CON-003: staff notes on a workspace (pinned first, then newest). Never shown to the workspace. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ params }) => ({ notes: await listTenantNotes(params.id) }),
});

/** CON-003: add a note (anyone who can open the workspace in the console). Audited. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  body: NoteInput,
  status: 201,
  handler: async ({ actor, params, body, meta }) => {
    const note = await createTenantNote(params.id, body, actor.userId);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "tenant.note.create", targetType: "PlatformNote", targetId: note.id, after: { workspaceId: params.id, kind: note.kind, pinned: note.pinned, length: note.body.length }, ip: meta.ip, userAgent: meta.userAgent });
    return { note: { id: note.id } };
  },
});
