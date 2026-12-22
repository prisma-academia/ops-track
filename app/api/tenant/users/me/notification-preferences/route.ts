import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { NotificationPrefs, readPrefs } from "@/lib/notifications/preferences";

/** NOT-003: the signed-in user's own notification preferences. */
export async function GET() {
  try {
    const actor = await requireTenantActor();
    const user = await prisma.tenantUser.findUniqueOrThrow({ where: { id: actor.userId }, select: { notificationPrefs: true } });
    return ok(readPrefs(user.notificationPrefs));
  } catch (e) {
    return handleError(e);
  }
}

export async function PUT(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const prefs = NotificationPrefs.parse(await request.json());
    await prisma.tenantUser.update({ where: { id: actor.userId }, data: { notificationPrefs: prefs } });
    return ok(prefs);
  } catch (e) {
    return handleError(e);
  }
}
