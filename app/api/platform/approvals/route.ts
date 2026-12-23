import { z } from "zod";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { listApprovals } from "@/lib/platform/four-eyes";

export const dynamic = "force-dynamic";

const Query = z.object({
  status: z.enum(["PENDING", "EXECUTED", "REJECTED", "CANCELLED", "EXPIRED"]).optional(),
  tenantId: z.string().max(64).optional(),
  take: z.coerce.number().int().min(1).max(200).optional(),
});

/** CON-003: four-eyes requests, newest first. */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_READ.key);
    const q = Query.parse(Object.fromEntries(new URL(request.url).searchParams));
    return ok({ approvals: await listApprovals(q) });
  } catch (e) {
    return handleError(e);
  }
}
