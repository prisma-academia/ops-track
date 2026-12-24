import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { isAllowedReceiptType } from "@/lib/storage/s3";
import { proxyTicket, storageConfigured } from "@/lib/storage/store";

/**
 * Start a payment-evidence upload.
 * SEC-015: no storage credential or signature leaves the server any more; the
 * ticket points the client at /api/tenant/upload/direct, which checks size
 * and the file's bytes before storing it.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, module: "FLEET" },
  body: z.object({ contentType: z.string().optional() }),
  handler: async ({ body: { contentType } }) => {
    if (contentType && !isAllowedReceiptType(contentType)) {
      throw new DomainError(400, "bad_type", "Receipt must be a PNG, JPEG, WebP image, or PDF document.");
    }
    if (!storageConfigured()) {
      throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
    }
    return proxyTicket("receipt");
  },
});
