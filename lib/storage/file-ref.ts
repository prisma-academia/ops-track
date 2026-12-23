import { FILE_REF_PREFIX, isStorageKey } from "@opstrack/contracts/common";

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
// ARCH-011: the reference format and its zod check (zUploadedFile) live in the
// shared mobile contracts, so the apps validate uploads the same way.
export { FILE_REF_PREFIX, isFileRef, isStorageKey, keyOfFileRef, zUploadedFile } from "@opstrack/contracts/common";

export function fileRefForKey(key: string): string {
  return `${FILE_REF_PREFIX}${key}`;
}

/** Whether a key was issued for this tenant and kind. */
export function keyIsFor(key: string, tenantId: string, kind: string): boolean {
  if (!isStorageKey(key)) return false;
  const [, owner, k] = key.split("/");
  return owner.endsWith(`-${tenantId}`) && k === kind;
}
