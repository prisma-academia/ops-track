import { requireTenantActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { announcementsFor } from "@/lib/platform/announcements";

/** CON-005: banners for the signed-in user; ?placement=changelog gives the What's new feed (CON-008). */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor();
    const placement = new URL(request.url).searchParams.get("placement") === "changelog" ? "CHANGELOG" : "BANNER";
    return ok(await announcementsFor(actor, new Date(), placement));
  } catch (e) {
    return handleError(e);
  }
}
