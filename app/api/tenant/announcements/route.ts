import { requireTenantActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { announcementsFor } from "@/lib/platform/announcements";

/** CON-005: banners for the signed-in user. */
export async function GET() {
  try {
    const actor = await requireTenantActor();
    return ok(await announcementsFor(actor));
  } catch (e) {
    return handleError(e);
  }
}
