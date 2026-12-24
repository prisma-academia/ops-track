import { z } from "zod";
import { requireTenantActor } from "@/lib/auth/guards";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { applyTenantRole } from "@/lib/auth/role-apply";

const Body = z.object({ roleTemplateId: z.string().min(1) });

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const { id } = await ctx.params;
    const { roleTemplateId } = Body.parse(await request.json());
    await requireTenantStepUp(actor.userId); // Q31: role changes need a fresh code
    // ID-007: the logic (and the remembered template id) lives in lib/auth/role-apply.ts.
    const r = await applyTenantRole({ actor, targetId: id, roleTemplateId, meta: requestMeta(request) });
    return ok({ permissions: r.permissions });
  } catch (e) {
    return handleError(e);
  }
}
