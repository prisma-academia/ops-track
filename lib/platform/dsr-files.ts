import { logger } from "@/lib/logger";
import { cleanupUploadedFiles } from "@/lib/storage/cleanup";
import { isStorageKey, keyOfFileRef } from "@/lib/storage/file-ref";
import { deleteObject, s3Configured } from "@/lib/storage/s3";

/**
 * Q4 follow-up (CON-012): remove the stored files of an erased person (KYC
 * documents, ID card and driver photos, licence scans) through the storage
 * layer. Called after the erase transaction has committed, so a storage
 * failure never leaves the database half-erased.
 *
 * Private objects (file references `/api/tenant/files/<key>` or bare keys
 * `tenants/<slug>-<tenantId>/...`) are deleted one by one and counted; a key
 * issued for another workspace is never touched. Older public links go
 * through the best-effort cleanup used elsewhere. The keys that could not be
 * removed are returned (they are random, not personal data) so staff can
 * retry them.
 */
export type StoredFile = { tenantId: string; ref: string };
export type FileRemoval = { removed: number; failed: string[]; skipped: number; storageOff: boolean };

export function privateKeyOf(ref: string): string | null {
  const fromRef = keyOfFileRef(ref);
  if (fromRef) return fromRef;
  return isStorageKey(ref) ? ref : null;
}

const ownedBy = (key: string, tenantId: string) => (key.split("/")[1] ?? "").endsWith(`-${tenantId}`);

export async function removeStoredFiles(files: StoredFile[]): Promise<FileRemoval> {
  const seen = new Set<string>();
  const unique = files.filter((f) => f.ref && !seen.has(`${f.tenantId}|${f.ref}`) && seen.add(`${f.tenantId}|${f.ref}`));
  const out: FileRemoval = { removed: 0, failed: [], skipped: 0, storageOff: false };
  if (!unique.length) return out;
  if (!s3Configured()) return { ...out, skipped: unique.length, storageOff: true };

  for (const f of unique) {
    const key = privateKeyOf(f.ref);
    if (key) {
      if (!ownedBy(key, f.tenantId)) {
        out.skipped++;
        continue;
      }
      try {
        await deleteObject(key, "private");
        out.removed++;
      } catch (err) {
        logger.warn({ err, tenantId: f.tenantId }, "dsr_erase_file_delete_failed");
        out.failed.push(key);
      }
    } else if (/^https?:\/\//.test(f.ref)) {
      // Legacy public link: best effort (errors are logged inside).
      await cleanupUploadedFiles([f.ref], f.tenantId);
      out.removed++;
    } else {
      out.skipped++;
    }
  }
  return out;
}
