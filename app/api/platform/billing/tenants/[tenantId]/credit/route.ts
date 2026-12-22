import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { adjustCredit } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

// Signed kobo as a string ("-50000" removes ₦500).
const Body = z.object({ amountKobo: z.string().regex(/^-?\d{1,13}$/), note: z.string().min(5).max(500) });

export async function POST(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  try {
    await requireCsrf(request);
    const { tenantId } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    const entry = await adjustCredit(tenantId, BigInt(body.amountKobo), body.note, actor.userId);
    await auditBilling(request, actor, "billing.credit.adjust", { type: "TenantCreditEntry", id: entry.id, tenantId }, body);
    return ok({ id: entry.id }, undefined, 201);
  } catch (err) {
    return handleError(err);
  }
}
