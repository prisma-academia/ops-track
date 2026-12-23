import { getContext } from "@/lib/db/tenant-context";
import { keyOfFileRef, zUploadedFile } from "./file-ref";

/**
 * OPS-009: zUploadedFile for server-side input, plus the check that a file
 * reference saved on a record was issued for the workspace saving it. Reads
 * were already refused across workspaces (/api/tenant/files checks the key's
 * tenant); this stops a reference to another workspace's object from being
 * stored at all. Old full URLs pass as before. Runs inside the request's
 * tenant context (defineRoute parses bodies after the auth guard binds it);
 * without a tenant bound (platform or scripts) only the format is checked.
 */
export function referenceIsForWorkspace(value: string, tenantId: string | null | undefined): boolean {
  const key = keyOfFileRef(value);
  if (!key || !tenantId) return true;
  const owner = key.split("/")[1] ?? "";
  return owner.endsWith(`-${tenantId}`);
}

export const zWorkspaceUpload = (max?: number) =>
  zUploadedFile(max).refine((v) => referenceIsForWorkspace(v, getContext()?.tenantId), { message: "This file belongs to another workspace. Upload it again." });
