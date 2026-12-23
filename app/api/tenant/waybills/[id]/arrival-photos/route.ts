import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { MULTIPART_OVERHEAD_BYTES, readBodyLimited, sniffReceiptType } from "@/lib/storage/upload-guard";
import { isAllowedImageType, MAX_RECEIPT_BYTES, presignPrivateGet, s3Configured, uploadPrivateObject } from "@/lib/storage/s3";

const MAX_PHOTOS = 10;

/**
 * INV-001 (US-5.1): arrival photos (truck, seals, plate) for a receipt. They
 * go to private storage only (never a public link) and are attached to the
 * receipt at once, so the arrival check can require one. Until the receipt is
 * complete, more can be added.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_WAYBILLS_WRITE.key, module: "STATION" },
  idempotent: false,
  status: 201,
  handler: async ({ actor, params, request, meta }) => {
    const id = (params as { id: string }).id;
    const allocation = await prisma.waybillAllocation.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true, status: true, arrivalPhotoKeys: true } });
    if (!allocation) throw new DomainError(404, "not_found", "Waybill allocation not found.");
    if (allocation.status !== "DISPATCHED" && allocation.status !== "DELIVERED") {
      throw new DomainError(400, "invalid_status", "Photos can only be added before the receipt is complete.");
    }
    if (allocation.arrivalPhotoKeys.length >= MAX_PHOTOS) throw new DomainError(409, "too_many_photos", `A receipt can have up to ${MAX_PHOTOS} arrival photos.`);
    if (!s3Configured()) throw new DomainError(503, "storage_unconfigured", "Private photo storage is not configured.");

    const raw = await readBodyLimited(request, MAX_RECEIPT_BYTES + MULTIPART_OVERHEAD_BYTES);
    let formData: FormData;
    try {
      formData = await new Response(new Blob([raw]), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      throw new DomainError(400, "invalid_file", "The file could not be read. Try a smaller one.");
    }
    const file = formData.get("file");
    if (!file || !(file instanceof Blob)) throw new DomainError(400, "invalid_file", "Missing file upload.");
    if (file.size > MAX_RECEIPT_BYTES) throw new DomainError(413, "file_too_large", `Photos must be ${MAX_RECEIPT_BYTES / (1024 * 1024)} MB or smaller.`);
    const body = Buffer.from(await file.arrayBuffer());
    const contentType = sniffReceiptType(body.subarray(0, 16));
    if (!contentType || !isAllowedImageType(contentType)) throw new DomainError(400, "invalid_type", "Upload a photo (JPG, PNG or WebP).");

    let key: string;
    try {
      ({ key } = await uploadPrivateObject({ tenantId: actor.tenantId, kind: "arrival-photo", contentType, body }));
    } catch (err) {
      logger.error({ err }, "arrival_photo_store_failed");
      throw new DomainError(502, "storage_error", "Could not store the photo. Try again.");
    }
    const updated = await prisma.waybillAllocation.update({ where: { id: allocation.id }, data: { arrivalPhotoKeys: { push: key } }, select: { arrivalPhotoKeys: true } });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "waybill.arrival_photo", targetType: "WaybillAllocation", targetId: allocation.id,
      after: { count: updated.arrivalPhotoKeys.length }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { key, index: updated.arrivalPhotoKeys.length - 1, count: updated.arrivalPhotoKeys.length };
  },
});

/** Open an arrival photo: a short-lived private link (redirect). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_WAYBILLS_READ.key, module: "STATION" },
  query: z.object({ index: z.coerce.number().int().min(0).max(MAX_PHOTOS - 1) }),
  handler: async ({ actor, params, query }) => {
    const id = (params as { id: string }).id;
    const allocation = await prisma.waybillAllocation.findFirst({ where: { id, tenantId: actor.tenantId }, select: { arrivalPhotoKeys: true } });
    const key = allocation?.arrivalPhotoKeys[query.index];
    if (!key) throw new DomainError(404, "not_found", "Photo not found.");
    const location = await presignPrivateGet(key);
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "private, no-store" } });
  },
});
