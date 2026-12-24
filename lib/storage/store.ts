import { DomainError } from "@/lib/api/domain-error";
import { isAllowedImageType, isAllowedReceiptType, MAX_LOGO_BYTES, MAX_RECEIPT_BYTES, s3Configured, uploadObject, uploadPrivateObject } from "./s3";
import { fileRefForKey } from "./file-ref";

/**
 * SEC-015: every browser and app upload goes through the server
 * (/api/tenant/upload/direct): size is enforced while streaming, the type
 * comes from the file's bytes.
 *
 * OPS-009: one storage provider, the shared S3-compatible store (Cloudinary
 * is no longer written to; old Cloudinary links in existing rows still open).
 *  - receipts and other evidence → the private bucket; the record stores a
 *    file reference (`/api/tenant/files/<key>`, lib/storage/file-ref.ts)
 *    that opens through a signed link for staff of the same workspace;
 *  - logos → the public bucket (shown on sign-in pages and documents);
 *  - KYC → the private bucket via /api/client/kyc/upload (D-65).
 */
export type UploadKind = "receipt" | "logo" | "kyc";

export const UPLOAD_RULES: Record<UploadKind, { maxBytes: number; allowed: (t: string) => boolean; label: string }> = {
  receipt: { maxBytes: MAX_RECEIPT_BYTES, allowed: isAllowedReceiptType, label: "a photo (JPG, PNG, WebP) or a PDF" },
  logo: { maxBytes: MAX_LOGO_BYTES, allowed: isAllowedImageType, label: "a PNG, JPEG or WebP image" },
  // COM-001: KYC documents (photo or PDF, same limits as receipts).
  kyc: { maxBytes: MAX_RECEIPT_BYTES, allowed: isAllowedReceiptType, label: "a photo (JPG, PNG, WebP) or a PDF" },
};

export const isUploadKind = (k: string | null): k is UploadKind => k === "receipt" || k === "logo" || k === "kyc";

export function storageConfigured(): boolean {
  return s3Configured();
}

/**
 * Store an upload. `publicUrl` is what the record should keep: a file
 * reference for private kinds, the public link for logos.
 */
export async function storeUpload(input: { tenantId: string; kind: UploadKind; contentType: string; body: Uint8Array }): Promise<{ key: string; publicUrl: string }> {
  if (!s3Configured()) throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
  if (input.kind === "logo") {
    return uploadObject({ tenantId: input.tenantId, contentType: input.contentType, kind: input.kind, body: input.body });
  }
  const { key } = await uploadPrivateObject({ tenantId: input.tenantId, contentType: input.contentType, kind: input.kind, body: input.body });
  return { key, publicUrl: fileRefForKey(key) };
}

/** The ticket every legacy "start upload" endpoint now returns: post the file to the server. */
export const proxyTicket = (kind: UploadKind) => ({ uploadType: "proxy" as const, url: `/api/tenant/upload/direct?kind=${kind}` });
