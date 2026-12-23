import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { loadTenant360 } from "@/lib/platform/tenant-360";

export const dynamic = "force-dynamic";

/** CON-003: tenant 360° (lifecycle, approvals, billing, usage, health, history). */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_READ.key);
    const { id } = await ctx.params;
    return ok(await loadTenant360(id));
  } catch (e) {
    return handleError(e);
  }
}
