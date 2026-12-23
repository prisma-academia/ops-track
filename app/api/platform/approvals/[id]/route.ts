import { z } from "zod";
import { requirePlatformActor } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { invalidateTenant } from "@/lib/tenant/gate-cache";
import { decideApproval } from "@/lib/platform/four-eyes";

export const dynamic = "force-dynamic";

const Body = z.object({
  decision: z.enum(["approve", "reject", "cancel"]),
  note: z.string().trim().max(500).optional(),
});

/**
 * CON-003: decide a four-eyes request. Approve runs the action (a different
 * staff member with the kind's permission, fresh two-step check); reject needs
 * a note; the requester (or an owner) can withdraw.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor();
    const { id } = await ctx.params;
    const body = Body.parse(await request.json());
    if (body.decision === "approve") await requirePlatformStepUp(actor.userId); // ID-005

    const { approval, before, result } = await decideApproval({ id, decision: body.decision, actor, note: body.note });
    if (approval.tenantId) invalidateTenant(approval.tenantId);

    const meta = requestMeta(request);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: `approval.${body.decision}`,
      tenantId: approval.tenantId,
      targetType: "PlatformApproval",
      targetId: approval.id,
      before: { status: before.status, kind: before.kind, requestedById: before.requestedById },
      after: { status: approval.status, note: approval.decisionNote },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    // CON-001: an approved staff role change is also logged on the staff member it changed.
    if (body.decision === "approve" && before.kind === "staff.set_role" && result && typeof result === "object" && "after" in result) {
      const r = result as { before: object; after: { staffRole: string; isSuperAdmin: boolean; permissions: string[] } };
      await audit({
        actorType: "PLATFORM_USER",
        actorId: actor.userId,
        action: "platform_user.set_staff_role",
        tenantId: null,
        targetType: "PlatformUser",
        targetId: before.targetId,
        before: r.before,
        after: { ...r.after, requestedById: before.requestedById, approvalId: approval.id, reason: before.reason },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    return ok({ approval });
  } catch (e) {
    return handleError(e);
  }
}
