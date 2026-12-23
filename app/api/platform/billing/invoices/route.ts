import { z } from "zod";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { INVOICE_STATUSES, searchInvoices } from "@/lib/billing/console-invoices";

export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().max(120).optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  tenantId: z.string().max(64).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** CON-004: invoices across workspaces (search by number or workspace). */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    return ok(await searchInvoices(Query.parse(params)));
  } catch (err) {
    return handleError(err);
  }
}
