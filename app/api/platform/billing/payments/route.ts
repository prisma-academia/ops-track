import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { ATTEMPT_STATUSES, listPayments } from "@/lib/billing/console-invoices";

export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().max(120).optional(),
  status: z.enum(ATTEMPT_STATUSES).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** CON-004: Yusr payment attempts (invoice payments and credit top-ups) across workspaces. */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return ok(await listPayments(Query.parse(params)));
  } catch (err) {
    return handleError(err);
  }
}
