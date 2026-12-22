import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { canWriteFleetUsers, canWriteStationUsers, requireAnyPermission } from "@/lib/auth/membership";
import { cutAccess } from "@/lib/auth/offboard";

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const { id } = await ctx.params;
    const meta = requestMeta(request);

    const target = await prisma.tenantUser.findUnique({ where: { id } });
    if (!target || target.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "User not found.");
    }
    if (target.isOwner) {
      throw new DomainError(409, "owner_protected", "Transfer ownership before deleting the owner.");
    }

    const isStationOnly = target.activeModules.includes("STATION") && !target.activeModules.includes("FLEET");
    if (isStationOnly) {
      requireAnyPermission(actor, canWriteStationUsers(actor));
      if (actor.organizationId && target.organizationId && actor.organizationId !== target.organizationId) {
        throw new DomainError(403, "forbidden", "You can only manage users in your organization.");
      }
    } else {
      requireAnyPermission(actor, canWriteFleetUsers(actor));
    }
    await prisma.tenantUser.update({
      where: { id },
      // NOT-002: a suspended user gets no pushes; their sessions end now.
      data: { status: "SUSPENDED", expoPushTokens: [] },
    });
    // ID-006: sessions, reset links and hand-off codes all stop working.
    await cutAccess("TENANT", id);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tenant_user.suspend",
      tenantId: actor.tenantId,
      targetType: "TenantUser",
      targetId: id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ suspended: true });
  } catch (e) {
    return handleError(e);
  }
}
