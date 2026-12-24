import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { cutAccess } from "@/lib/auth/offboard";
import { assertHandOverTarget, handOverOpenWork } from "@/lib/auth/hand-over";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requireUserWriteAccess } from "@/lib/auth/membership";

const BanBody = z.object({
  reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(500),
  /** ID-006: who takes over their open exceptions and reviews; omitted = unassigned. */
  handOverToId: z.string().min(1).max(100).nullish(),
});

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const { id } = await ctx.params;
    const { reason, handOverToId } = BanBody.parse(await request.json());
    const meta = requestMeta(request);

    const target = await prisma.tenantUser.findUnique({ where: { id } });
    if (!target || target.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "User not found.");
    }
    if (target.isOwner) {
      throw new DomainError(409, "owner_protected", "The owner cannot be banned.");
    }
    if (target.id === actor.userId) {
      throw new DomainError(409, "self_forbidden", "You cannot ban your own account.");
    }
    requireUserWriteAccess(actor, target);
    if (target.status === "SUSPENDED") {
      throw new DomainError(409, "already_banned", "This user is already banned.");
    }
    if (handOverToId) await assertHandOverTarget(actor.tenantId, id, handOverToId);
    await requireTenantStepUp(actor.userId); // Q31 follow-up: banning someone needs a fresh code

    await prisma.tenantUser.update({
      where: { id },
      data: { status: "SUSPENDED", bannedReason: reason, expoPushTokens: [] },
    });
    // ID-006: sessions, reset links and hand-off codes all stop working.
    await cutAccess("TENANT", id);
    // ID-006: open exceptions and reviews move on; their approval links stop working.
    const handedOver = await handOverOpenWork({ tenantId: actor.tenantId, fromUserId: id, toUserId: handOverToId ?? null, actorId: actor.userId });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tenant_user.ban",
      tenantId: actor.tenantId,
      targetType: "TenantUser",
      targetId: id,
      after: { status: "SUSPENDED", reason, handedOver } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ banned: true, handedOver });
  } catch (e) {
    return handleError(e);
  }
}
