import { z } from "zod";

/**
 * OPS-009: what a record stores for an uploaded file. New uploads are kept
 * in the private bucket and stored as a *file reference*: the object key
 * behind a fixed app path, `/api/tenant/files/<key>`. No host, bucket or
 * provider is stored, so storage can move without rewriting rows, and the
 * value works as is in `<img src>` / `<a href>`: the route checks the
 * caller and redirects to a short-lived signed link.
 *
 * Older rows keep the full public URL they were saved with (Cloudinary or the
 * public bucket); both forms are accepted and shown.
 *
 * Safe to import from client components (no server-only imports).
 */
export const FILE_REF_PREFIX = "/api/tenant/files/";

/** Keys look like tenants/<slug>-<tenantId>/<kind>/<16 hex>.<ext> (lib/storage/s3.ts). */
const KEY_RE = /^tenants\/[a-z0-9-]*\/[a-z-]+\/[a-f0-9]{16}\.[a-z0-9]+$/;

export const isStorageKey = (key: string): boolean => KEY_RE.test(key);

export function fileRefForKey(key: string): string {
  return `${FILE_REF_PREFIX}${key}`;
}

/** The object key inside a file reference, or null for anything else (old URLs included). */
export function keyOfFileRef(value: string | null | undefined): string | null {
  if (!value || !value.startsWith(FILE_REF_PREFIX)) return null;
  const key = value.slice(FILE_REF_PREFIX.length);
  return isStorageKey(key) ? key : null;
}

export const isFileRef = (value: string | null | undefined): boolean => keyOfFileRef(value) !== null;

/** Whether a key was issued for this tenant and kind. */
export function keyIsFor(key: string, tenantId: string, kind: string): boolean {
  if (!isStorageKey(key)) return false;
  const [, owner, k] = key.split("/");
  return owner.endsWith(`-${tenantId}`) && k === kind;
}

const isHttpUrl = (v: string) => /^https?:\/\//i.test(v) && URL.canParse(v);

/** zod: an uploaded file, as a file reference (new) or an http(s) URL (older rows). */
export const zUploadedFile = (max = 2048) =>
  z.string().trim().max(max).refine((v) => isFileRef(v) || isHttpUrl(v), { message: "Upload the file again." });
