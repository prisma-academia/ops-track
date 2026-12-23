import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { ALL_PLATFORM_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { createPlatformRoleTemplate, listPlatformRoleTemplates } from "@/lib/platform/staff-admin";

const CreateBody = z.object({
  name: z.string().min(1).max(80),
  permissions: z.array(z.string()).min(0),
});

export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ROLES_READ.key },
  handler: async () => listPlatformRoleTemplates(),
});

export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ROLES_WRITE.key },
  body: CreateBody,
  handler: async ({ actor, body, meta }) => {
    const allowed = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);
    const cleaned = body.permissions.filter((p) => allowed.has(p));
    const created = await createPlatformRoleTemplate(body.name, cleaned);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_role.create",
      tenantId: null,
      targetType: "RoleTemplate",
      targetId: created.id,
      after: { name: created.name, permissions: cleaned } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { role: created };
  },
});
