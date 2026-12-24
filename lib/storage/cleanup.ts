/**
 * Best-effort cleanup of uploaded receipt files.
 *
 * When a record is deleted we attempt to remove its uploaded objects. If the
 * call fails the error is logged but never propagated: cleanup must never
 * block the primary delete.
 *
 * OPS-009: handles file references (`/api/tenant/files/<key>`, private
 * bucket) as well as older public-bucket URLs.
 */

import { env } from "@/lib/env";
import { deleteObject, s3Configured } from "./s3";
import { keyOfFileRef } from "./file-ref";

function extractPublicS3Key(url: string): string | null {
  try {
    const bucket = env.S3_BUCKET!;

    if (env.S3_PUBLIC_BASE_URL && url.startsWith(env.S3_PUBLIC_BASE_URL)) {
      return url.slice(env.S3_PUBLIC_BASE_URL.replace(/\/$/, "").length + 1);
    }

    const u = new URL(url);

    // Virtual-hosted style: https://<bucket>.s3.<region>.amazonaws.com/<key>
    if (u.hostname.startsWith(`${bucket}.`)) {
      return u.pathname.slice(1);
    }

    // Path-style (MinIO default): https://endpoint/<bucket>/<key>
    if (u.pathname.startsWith(`/${bucket}/`)) {
      return u.pathname.slice(`/${bucket}/`.length);
    }
  } catch { /* ignore */ }
  return null;
}

/**
 * Attempt to delete one or more uploaded files (file references or old URLs).
 * Best-effort only: errors are swallowed and logged. Only call it for files
 * owned by the record being deleted; private files of another workspace are skipped.
 */
export async function cleanupUploadedFiles(urls: (string | null | undefined)[], tenantId: string): Promise<void> {
  if (!s3Configured()) return;
  const unique = [...new Set(urls.filter(Boolean))] as string[];
  if (unique.length === 0) return;

  await Promise.allSettled(
    unique.map(async (url) => {
      try {
        const privateKey = keyOfFileRef(url);
        // A reference copied from another workspace is never deleted from here.
        if (privateKey) return privateKey.split("/")[1].endsWith(`-${tenantId}`) ? await deleteObject(privateKey, "private") : undefined;
        const publicKey = extractPublicS3Key(url);
        if (publicKey) await deleteObject(publicKey, "public");
      } catch (err) {
        console.warn(`Failed to clean up uploaded file ${url}:`, err);
      }
    }),
  );
}
