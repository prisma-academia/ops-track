import { z } from "zod";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ASSIGNABLE_STAFF_ROLES } from "@/lib/auth/staff-roles";
import { assertStaffRoleChangeAllowed, assignStaffRole, hasSecondApprover } from "@/lib/auth/staff-role-assign";
import { requestApproval } from "@/lib/platform/four-eyes";

export const dynamic = "force-dynamic";
const Body = z.object({
  role: z.enum(ASSIGNABLE_STAFF_ROLES),
  /** Why the role changes; required when the change waits for a second approver. */
  reason: z.string().trim().max(500).optional(),
});

/**
 * CON-001: set a staff member's console role (copies its permissions).
 * todov1/22 §2.1 four-eyes: when another staff member could approve, this
 * asks for approval (reason required) and the change runs when they approve
 * it. In a console with nobody else to approve, it applies at once.
 */
export async function PUT(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_USERS_WRITE.key);
    await requirePlatformStepUp(actor.userId); // ID-005
    const { id } = await ctx.params;
    const { role, reason } = Body.parse(await request.json());
    const meta = requestMeta(request);

    const target = await assertStaffRoleChangeAllowed(actor, id, role);
    const fromRole = target.isSuperAdmin ? "OWNER" : target.staffRole;
    const ownerChange = role === "OWNER" || target.isSuperAdmin;

    if (await hasSecondApprover(actor.userId, id, ownerChange)) {
      if (!reason) throw new DomainError(400, "reason_required", "Say why this role changes. A second staff member has to approve it.");
      const approval = await requestApproval({
        kind: "staff.set_role",
        tenantId: null,
        targetType: "PlatformUser",
        targetId: id,
        payload: { role, fromRole },
        reason,
        requestedById: actor.userId,
      });
      await audit({
        actorType: "PLATFORM_USER",
        actorId: actor.userId,
        action: "platform_user.set_staff_role.requested",
        tenantId: null,
        targetType: "PlatformApproval",
        targetId: approval.id,
        after: { userId: id, fromRole, role, reason, expiresAt: approval.expiresAt.toISOString() },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return ok({ pending: true, approval: { id: approval.id, expiresAt: approval.expiresAt.toISOString() } });
    }

    const result = await assignStaffRole(actor, id, role);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.set_staff_role",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: id,
      before: result.before,
      after: {
        staffRole: result.after.staffRole,
        isSuperAdmin: result.after.isSuperAdmin,
        permissions: result.after.permissions,
        reason: reason ?? null,
        // Recorded so a reviewer can see the change skipped four-eyes, and why.
        fourEyes: "skipped_no_second_approver",
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ pending: false, user: result.after });
  } catch (e) {
    return handleError(e);
  }
}
