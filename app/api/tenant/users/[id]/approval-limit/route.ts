import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";

const Body = z.object({ approvalLimit: z.number().min(0).max(1_000_000_000).nullable() });

/** ID-002: the owner sets how much a user may approve (null = up to the owner threshold). */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    if (!actor.isOwner) throw new DomainError(403, "forbidden", "Only the workspace owner can set approval limits.");
    const { id } = await ctx.params;
    const { approvalLimit } = Body.parse(await request.json());
    const target = await prisma.tenantUser.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true, isOwner: true, approvalLimit: true } });
    if (!target) throw new DomainError(404, "not_found", "User not found.");
    if (target.isOwner) throw new DomainError(409, "owner_protected", "The owner has no approval limit.");
    const updated = await prisma.tenantUser.update({ where: { id }, data: { approvalLimit }, select: { approvalLimit: true } });
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "user.approval_limit", tenantId: actor.tenantId, targetType: "TenantUser", targetId: id, before: { approvalLimit: target.approvalLimit != null ? Number(target.approvalLimit) : null } as object, after: { approvalLimit } as object, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ approvalLimit: updated.approvalLimit != null ? Number(updated.approvalLimit) : null });
  } catch (e) {
    return handleError(e);
  }
}
