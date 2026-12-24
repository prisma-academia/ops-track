import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { canWriteFleetUsers, canWriteStationUsers, requireAnyPermission } from "@/lib/auth/membership";
import { cutAccess } from "@/lib/auth/offboard";
import { assertHandOverTarget, handOverOpenWork } from "@/lib/auth/hand-over";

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
    // ID-006: ?handOverTo=<userId> moves their open work to a colleague; omitted = unassigned.
    const handOverTo = new URL(request.url).searchParams.get("handOverTo") || null;
    if (handOverTo) await assertHandOverTarget(actor.tenantId, id, handOverTo);
    await requireTenantStepUp(actor.userId); // Q31 follow-up: suspending someone needs a fresh code, as banning does
    await prisma.tenantUser.update({
      where: { id },
      // NOT-002: a suspended user gets no pushes; their sessions end now.
      data: { status: "SUSPENDED", expoPushTokens: [] },
    });
    // ID-006: sessions, reset links and hand-off codes all stop working.
    await cutAccess("TENANT", id);
    const handedOver = await handOverOpenWork({ tenantId: actor.tenantId, fromUserId: id, toUserId: handOverTo, actorId: actor.userId });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tenant_user.suspend",
      tenantId: actor.tenantId,
      targetType: "TenantUser",
      targetId: id,
      after: { handedOver } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ suspended: true, handedOver });
  } catch (e) {
    return handleError(e);
  }
}
