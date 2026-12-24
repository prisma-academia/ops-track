import { requireTenantActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { dismissAnnouncement } from "@/lib/platform/announcements";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const { id } = await params;
    return ok({ dismissed: await dismissAnnouncement(actor, id) });
  } catch (e) {
    return handleError(e);
  }
}
