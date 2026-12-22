import { z } from "zod";
import { requireTenantActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { isAllowedReceiptType } from "@/lib/storage/s3";
import { proxyTicket, storageConfigured } from "@/lib/storage/store";

const Body = z.object({
  contentType: z.string().optional(),
});

/**
 * Start a receipt upload (station screens). Any signed-in tenant user.
 * SEC-015: no storage credential or signature leaves the server any more; the
 * ticket points the client at /api/tenant/upload/direct, which checks size
 * and the file's bytes before storing it.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    await requireTenantActor();
    const { contentType } = Body.parse(await request.json().catch(() => ({})));
    if (contentType && !isAllowedReceiptType(contentType)) {
      throw new DomainError(400, "bad_type", "Upload a photo (JPG, PNG, WebP) or a PDF.");
    }
    if (!storageConfigured()) {
      throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
    }
    return ok(proxyTicket("receipt"));
  } catch (e) {
    return handleError(e);
  }
}
