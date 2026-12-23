import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { resolveHost } from "@/lib/auth/context";
import { hasPermission } from "@/lib/auth/permissions";
import { AuthError } from "@/lib/auth/guards";
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { isUploadKind, storageConfigured, storeUpload, UPLOAD_RULES } from "@/lib/storage/store";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited, sniffReceiptType } from "@/lib/storage/upload-guard";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The one upload path for web and mobile (SEC-015). `?kind=receipt` (default:
 * photo or PDF, 8 MB) or `?kind=logo` (image, 2 MB; branding or organisation
 * managers only). Size is enforced while streaming; the stored type comes from
 * the file's own bytes.
 */
export async function POST(request: Request) {
  // DOM-002: this route is outside the proxy matcher (no body buffering), so it applies the host policy itself.
  if (!apiAllowedOnHost(resolveHost(request.headers.get("host")).mode, "/api/tenant/upload/direct")) {
    return Response.json({ data: null, error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }
  try {
    await requireCsrf(request);
    // ID-008: outside the proxy, so the method header is not ours: refuse view-only support sessions explicitly.
    const actor = await requireTenantActor(undefined, undefined, { mutation: true });
    const kindParam = new URL(request.url).searchParams.get("kind") ?? "receipt";
    if (!isUploadKind(kindParam)) throw new DomainError(400, "invalid_kind", "Unknown upload kind.");
    if (kindParam === "logo") {
      const canBrand = hasPermission(actor, PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key) || hasPermission(actor, PERMISSIONS.TENANT_FLEET_ORGANIZATIONS_WRITE.key);
      if (!canBrand) throw new AuthError(403, "Forbidden.");
    }
    const rules = UPLOAD_RULES[kindParam];

    if (!storageConfigured()) {
      throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
    }

    // H-11: refuse oversized bodies before (or while) reading them.
    const raw = await readBodyLimited(request, rules.maxBytes + MULTIPART_OVERHEAD_BYTES);
    let formData: FormData;
    try {
      formData = await new Response(new Blob([raw]), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      throw new DomainError(400, "invalid_file", "The file could not be read. Try a smaller one.");
    }
    const file = formData.get("file");
    if (!file || !(file instanceof Blob)) {
      throw new DomainError(400, "invalid_file", "Missing file upload.");
    }
    if (file.size > rules.maxBytes) {
      throw new DomainError(413, "file_too_large", `File must be ${rules.maxBytes / (1024 * 1024)} MB or smaller.`);
    }

    // The stored type comes from the file's own bytes, not the client's label or extension.
    const body = Buffer.from(await file.arrayBuffer());
    const contentType = sniffReceiptType(body.subarray(0, 16));
    if (!contentType || !rules.allowed(contentType)) {
      throw new DomainError(400, "invalid_type", `Upload ${rules.label}.`);
    }

    try {
      const { publicUrl, key } = await storeUpload({ tenantId: actor.tenantId, kind: kindParam, contentType, body });
      return ok({ publicUrl, key });
    } catch (err) {
      if (err instanceof DomainError) throw err;
      logger.error({ err }, "upload_store_failed");
      throw new DomainError(502, "storage_error", "Could not store the file. Try again.");
    }
  } catch (e) {
    return handleError(e);
  }
}
