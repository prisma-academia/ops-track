import { requireTenantActor } from "@/lib/auth/guards";
import { resolveHost } from "@/lib/auth/context";
import { DomainError, handleError } from "@/lib/api/errors";
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";
import { keyIsFor } from "@/lib/storage/file-ref";
import { presignPrivateGet, s3Configured } from "@/lib/storage/s3";

export const runtime = "nodejs";

/**
 * OPS-009: open a private upload (receipt, slip, evidence photo) by its file
 * reference, `/api/tenant/files/<key>`. Staff of the workspace that uploaded
 * it get a 302 to a 5-minute signed link; anyone else gets 404, so a
 * reference copied into another workspace's record opens nothing.
 *
 * KYC documents are not served here: they open through the audited
 * /api/tenant/clients/[id]/kyc/[docId] route (D-65).
 */
const READABLE_KINDS = ["receipt"] as const;

export async function GET(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  // The key ends in a file extension, so the proxy (which skips dotted paths) does not run: apply the host policy here.
  if (!apiAllowedOnHost(resolveHost(request.headers.get("host")).mode, "/api/tenant/files")) {
    return Response.json({ data: null, error: { code: "not_found", message: "Not found." } }, { status: 404 });
  }
  try {
    const actor = await requireTenantActor();
    const key = (await params).key.join("/");
    if (!READABLE_KINDS.some((kind) => keyIsFor(key, actor.tenantId, kind))) throw new DomainError(404, "not_found", "File not found.");
    if (!s3Configured()) throw new DomainError(503, "storage_unconfigured", "Object storage is not configured.");
    const location = await presignPrivateGet(key);
    return new Response(null, { status: 302, headers: { location, "cache-control": "private, no-store", "referrer-policy": "no-referrer" } });
  } catch (e) {
    return handleError(e);
  }
}
