import { requireClientActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { DomainError, handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { logger } from "@/lib/logger";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited, sniffReceiptType } from "@/lib/storage/upload-guard";
import { UPLOAD_RULES } from "@/lib/storage/store";
import { s3Configured, uploadPrivateObject } from "@/lib/storage/s3";

/**
 * COM-001: a client uploads a KYC document (photo or PDF, 8 MB). Same checks
 * as the staff upload path: size limit before reading, type from the bytes.
 * Returns the object key, which the client then attaches with POST /api/client/kyc.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireClientActor("account");
    const rules = UPLOAD_RULES.kyc;
    // D-65: personal documents only go to private S3 storage, never to a public CDN.
    if (!s3Configured()) throw new DomainError(503, "storage_unconfigured", "Private document storage is not configured.");
    const raw = await readBodyLimited(request, rules.maxBytes + MULTIPART_OVERHEAD_BYTES);
    let formData: FormData;
    try {
      formData = await new Response(new Blob([raw]), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      throw new DomainError(400, "invalid_file", "The file could not be read. Try a smaller one.");
    }
    const file = formData.get("file");
    if (!file || !(file instanceof Blob)) throw new DomainError(400, "invalid_file", "Missing file upload.");
    if (file.size > rules.maxBytes) throw new DomainError(413, "file_too_large", `File must be ${rules.maxBytes / (1024 * 1024)} MB or smaller.`);
    const body = Buffer.from(await file.arrayBuffer());
    const contentType = sniffReceiptType(body.subarray(0, 16));
    if (!contentType || !rules.allowed(contentType)) throw new DomainError(400, "invalid_type", `Upload ${rules.label}.`);
    try {
      const { key } = await uploadPrivateObject({ tenantId: actor.tenantId, kind: "kyc", contentType, body });
      return ok({ key });
    } catch (err) {
      if (err instanceof DomainError) throw err;
      logger.error({ err }, "kyc_upload_store_failed");
      throw new DomainError(502, "storage_error", "Could not store the file. Try again.");
    }
  } catch (e) {
    return handleError(e);
  }
}
