import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { acknowledgeException } from "@/lib/billing/console";
import { auditBilling } from "@/lib/billing/console-audit";

const Body = z.object({ note: z.string().min(3).max(1000) });

/** BIL-014: mark a late/over/reversed payment as reviewed (note required). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_WRITE.key);
    const body = Body.parse(await request.json());
    await acknowledgeException(id, actor.userId);
    await auditBilling(request, actor, "billing.exception.reviewed", { type: "WebhookEvent", id }, body);
    return ok({ reviewed: true });
  } catch (err) {
    return handleError(err);
  }
}
