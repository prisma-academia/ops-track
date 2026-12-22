import { requireTenantActor } from "@/lib/auth/guards";
import { resolveHost } from "@/lib/auth/context";
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import {
  isAllowedReceiptType,
  MAX_RECEIPT_BYTES,
  s3Configured,
  uploadObject,
} from "@/lib/storage/s3";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited, sniffReceiptType } from "@/lib/storage/upload-guard";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Server-side receipt upload for mobile (and other clients that cannot reach
 * internal MinIO presigned PUT URLs). Streams the file into object storage.
 */
export async function POST(request: Request) {
  // DOM-002: this route is outside the proxy matcher (no body buffering), so it applies the host policy itself.
  if (!apiAllowedOnHost(resolveHost(request.headers.get("host")).mode, "/api/tenant/upload/direct")) {
    return Response.json({ data: null, error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();

    if (!s3Configured()) {
      throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
    }

    // H-11: refuse oversized bodies before (or while) reading them.
    const raw = await readBodyLimited(request, MAX_RECEIPT_BYTES + MULTIPART_OVERHEAD_BYTES);
    let formData: FormData;
    try {
      formData = await new Response(new Blob([raw]), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      throw new DomainError(400, "invalid_file", "Receipt file could not be read. Try a smaller photo.");
    }
    const file = formData.get("file");
    if (!file || !(file instanceof Blob)) {
      throw new DomainError(400, "invalid_file", "Missing file upload.");
    }

    if (file.size > MAX_RECEIPT_BYTES) {
      throw new DomainError(
        413,
        "file_too_large",
        `File must be ${MAX_RECEIPT_BYTES / (1024 * 1024)} MB or smaller.`,
      );
    }

    // The stored type comes from the file's own bytes, not the client's label or extension.
    const body = Buffer.from(await file.arrayBuffer());
    const contentType = sniffReceiptType(body.subarray(0, 16));
    if (!contentType || !isAllowedReceiptType(contentType)) {
      throw new DomainError(400, "invalid_type", "Upload a photo (JPG, PNG, WebP) or a PDF.");
    }

    let publicUrl: string;
    try {
      ({ publicUrl } = await uploadObject({
        tenantId: actor.tenantId,
        contentType,
        kind: "receipt",
        body,
      }));
    } catch (err) {
      logger.error({ err }, "receipt_upload_failed");
      throw new DomainError(502, "storage_error", "Could not store the receipt. Try again.");
    }

    return ok({ publicUrl });
  } catch (e) {
    return handleError(e);
  }
}
