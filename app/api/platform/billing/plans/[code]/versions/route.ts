import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { createPlanVersion } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";
import { koboJson } from "@/lib/billing/money";

const Body = z.object({
  priceKobo: z.union([z.string().regex(/^\d{1,13}$/), z.number().int().min(0)]),
  interval: z.enum(["MONTH", "YEAR"]).default("MONTH"),
  trialDays: z.number().int().min(0).max(90).default(14),
  entitlements: z.record(z.string(), z.unknown()),
  activate: z.boolean().default(false),
});

/** D-04/BIL-004: set a price by creating a new immutable plan version. */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    await requireCsrf(request);
    const { code } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const v = await createPlanVersion(code, { ...body, priceKobo: BigInt(body.priceKobo) });
    await auditBilling(request, actor, "billing.plan.version_created", { type: "BillingPlanVersion", id: v.id }, { code, ...body });
    return ok({ id: v.id, version: v.version, status: v.status, priceKobo: koboJson(v.priceKobo) }, undefined, 201);
  } catch (err) {
    return handleError(err);
  }
}
