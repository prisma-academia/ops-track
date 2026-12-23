import { DomainError } from "@/lib/api/domain-error";
import { isAllowedImageType, isAllowedReceiptType, MAX_LOGO_BYTES, MAX_RECEIPT_BYTES, s3Configured, uploadObject } from "./s3";
import { cloudinaryConfigured, uploadToCloudinary } from "./cloudinary";

/**
 * SEC-015: every browser and app upload goes through the server
 * (/api/tenant/upload/direct): size is enforced while streaming, the type
 * comes from the file's bytes, then the file is stored in S3 or, if S3 is not
 * configured, in Cloudinary (signed server-side).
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
  return s3Configured() || cloudinaryConfigured();
}

export async function storeUpload(input: { tenantId: string; kind: UploadKind; contentType: string; body: Uint8Array }) {
  if (s3Configured()) {
    return uploadObject({ tenantId: input.tenantId, contentType: input.contentType, kind: input.kind, body: input.body });
  }
  if (cloudinaryConfigured()) {
    return uploadToCloudinary({ body: input.body, contentType: input.contentType, folder: `opstrack/${input.tenantId}/${input.kind}` });
  }
  throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
}

/** The ticket every legacy "start upload" endpoint now returns: post the file to the server. */
export const proxyTicket = (kind: UploadKind) => ({ uploadType: "proxy" as const, url: `/api/tenant/upload/direct?kind=${kind}` });
