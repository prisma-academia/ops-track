import { z } from "zod";

/**
 * ARCH-011: building blocks shared by the mobile-facing schemas. This package
 * imports nothing but zod, so the Expo app (or any other client) can use it
 * unchanged once both live in one repository (docs/adr/ADR-ARCH-02).
 */

/** A server id as the API hands it out (uuid today; kept loose on purpose). */
export const zId = z.string().trim().min(1).max(64);

/** A business date, YYYY-MM-DD, in the workspace's time zone. */
export const zIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

/**
 * OPS-009: an uploaded file is stored as a file reference, the object key
 * behind a fixed app path. Older rows keep a full http(s) URL.
 */
export const FILE_REF_PREFIX = "/api/tenant/files/";

/** Keys look like tenants/<slug>-<tenantId>/<kind>/<16 hex>.<ext>. */
const KEY_RE = /^tenants\/[a-z0-9-]*\/[a-z-]+\/[a-f0-9]{16}\.[a-z0-9]+$/;

export const isStorageKey = (key: string): boolean => KEY_RE.test(key);

/** The object key inside a file reference, or null for anything else (old URLs included). */
export function keyOfFileRef(value: string | null | undefined): string | null {
  if (!value || !value.startsWith(FILE_REF_PREFIX)) return null;
  const key = value.slice(FILE_REF_PREFIX.length);
  return isStorageKey(key) ? key : null;
}

export const isFileRef = (value: string | null | undefined): boolean => keyOfFileRef(value) !== null;

const isHttpUrl = (v: string) => /^https?:\/\//i.test(v) && URL.canParse(v);

/** An uploaded file: a file reference (new) or an http(s) URL (older rows). */
export const zUploadedFile = (max = 2048) =>
  z.string().trim().max(max).refine((v) => isFileRef(v) || isHttpUrl(v), { message: "Upload the file again." });

/** The error half of every response envelope. `code` is one of the API's error catalogue keys. */
export const ApiErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string().optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

/** Every /api/v1 response: `{ data, error, meta }`, exactly one of data or error set. */
export const apiEnvelope = <T extends z.ZodType>(data: T) =>
  z.object({
    data: data.nullable(),
    error: ApiErrorBody.nullable(),
    meta: z.record(z.string(), z.unknown()).optional(),
  });
