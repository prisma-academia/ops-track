import { z } from "zod";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ASSIGNABLE_STAFF_ROLES } from "@/lib/auth/staff-roles";
import { assignStaffRole } from "@/lib/auth/staff-role-assign";

export const dynamic = "force-dynamic";
const Body = z.object({ role: z.enum(ASSIGNABLE_STAFF_ROLES) });

/** CON-001: set a staff member's console role (copies its permissions). */
export async function PUT(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_USERS_WRITE.key);
    await requirePlatformStepUp(actor.userId); // ID-005
    const { id } = await ctx.params;
    const { role } = Body.parse(await request.json());
    const result = await assignStaffRole(actor, id, role);
    const meta = requestMeta(request);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.set_staff_role",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: id,
      before: result.before,
      after: { staffRole: result.after.staffRole, isSuperAdmin: result.after.isSuperAdmin, permissions: result.after.permissions },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ user: result.after });
  } catch (e) {
    return handleError(e);
  }
}
