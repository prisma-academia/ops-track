import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { updateAddon } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({
  name: z.string().min(1).max(100).optional(),
  unitPriceKobo: z.union([z.string().regex(/^\d{1,13}$/), z.number().int().min(0)]).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    await requireCsrf(request);
    const { code } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const a = await updateAddon(code, { ...body, unitPriceKobo: body.unitPriceKobo === undefined ? undefined : BigInt(body.unitPriceKobo) });
    await auditBilling(request, actor, "billing.addon.update", { type: "BillingAddon", id: a.id }, body);
    return ok({ code: a.code, status: a.status });
  } catch (err) {
    return handleError(err);
  }
}
