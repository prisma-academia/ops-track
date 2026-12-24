import { prisma } from "@/lib/db/client";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { assertCanActOnUser } from "@/lib/auth/grant-policy";
import { cutAccess } from "@/lib/auth/offboard";
import { assertConsoleHandOverTarget, handOverConsoleWork } from "@/lib/auth/console-hand-over";

/**
 * ID-006: offboard platform staff. DELETE deactivates (sessions, reset links
 * and hand-off codes go; the account and everything it authored stay);
 * PATCH {status:"ACTIVE"} restores it. Never yourself, never the last active
 * super admin. ID-006 follow-up: DELETE ?handOverTo=<staff id> hands their open
 * support tickets and data requests to that colleague (omitted = unassigned).
 */
async function load(request: Request, ctx: { params: Promise<{ id: string }> }, action: string) {
  await requireCsrf(request);
  const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_USERS_WRITE.key);
  await requirePlatformStepUp(actor.userId); // ID-005
  const { id } = await ctx.params;
  const user = await prisma.platformUser.findUnique({ where: { id } });
  if (!user) throw new DomainError(404, "not_found", "User not found.");
  if (user.id === actor.userId) throw new DomainError(409, "self_forbidden", "You cannot change your own account's access.");
  assertCanActOnUser({
    actor: { userId: actor.userId, privileged: actor.isSuperAdmin, held: actor.permissions },
    target: { id: user.id, privileged: user.isSuperAdmin, permissions: user.permissions },
    action,
  });
  return { actor, user };
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { actor, user } = await load(request, ctx, "deactivate");
    if (user.status !== "ACTIVE") throw new DomainError(409, "already_inactive", "This account is already deactivated.");
    if (user.isSuperAdmin) {
      const others = await prisma.platformUser.count({ where: { isSuperAdmin: true, status: "ACTIVE", id: { not: user.id } } });
      if (others === 0) throw new DomainError(409, "last_super_admin", "Make someone else a super admin first.");
    }
    const handOverTo = new URL(request.url).searchParams.get("handOverTo") || null;
    if (handOverTo) await assertConsoleHandOverTarget(user.id, handOverTo);
    await prisma.platformUser.update({ where: { id: user.id }, data: { status: "SUSPENDED" } });
    const cut = await cutAccess("PLATFORM", user.id);
    const handedOver = await handOverConsoleWork({ fromUserId: user.id, toUserId: handOverTo, actorId: actor.userId });
    const meta = requestMeta(request);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.deactivate",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: user.id,
      after: { status: "SUSPENDED", ...cut, handedOver },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ deactivated: true, handedOver });
  } catch (e) {
    return handleError(e);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { actor, user } = await load(request, ctx, "reactivate");
    const body = (await request.json().catch(() => null)) as { status?: unknown } | null;
    if (body?.status !== "ACTIVE") throw new DomainError(400, "validation_error", 'Only {"status":"ACTIVE"} is supported.');
    if (user.status === "ACTIVE") return ok({ reactivated: false });
    // Back in with a fresh start: unlocked, and a password change on next sign-in.
    await prisma.platformUser.update({
      where: { id: user.id },
      data: { status: "ACTIVE", failedLoginAttempts: 0, lockedUntil: null, mustChangePassword: true },
    });
    const meta = requestMeta(request);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_user.reactivate",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: user.id,
      after: { status: "ACTIVE" },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ reactivated: true });
  } catch (e) {
    return handleError(e);
  }
}
