import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { isAllowedImageType } from "@/lib/storage/s3";
import { proxyTicket, storageConfigured } from "@/lib/storage/store";

const Body = z.object({
  contentType: z.string().optional(),
});

/**
 * Start a branding upload (logo, background, signature).
 * SEC-015: no storage credential or signature leaves the server any more; the
 * ticket points the client at /api/tenant/upload/direct, which checks size
 * and the file's bytes before storing it.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    await requireTenantActor(PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key);
    const { contentType } = Body.parse(await request.json().catch(() => ({})));
    if (contentType && !isAllowedImageType(contentType)) {
      throw new DomainError(400, "bad_type", "Logo must be a PNG, JPEG, or WebP image.");
    }
    if (!storageConfigured()) {
      throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
    }
    return ok(proxyTicket("logo"));
  } catch (e) {
    return handleError(e);
  }
}
