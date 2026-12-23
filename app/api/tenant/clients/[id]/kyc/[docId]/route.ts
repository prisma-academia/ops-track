import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { DomainError, handleError } from "@/lib/api/errors";
import { presignPrivateGet } from "@/lib/storage/s3";

/** D-65: open a client's KYC document through a 5-minute signed link. Every view is audited. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  try {
    const { id, docId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
    const doc = await prisma.clientKycDocument.findFirst({ where: { id: docId, clientId: id, tenantId: actor.tenantId }, select: { storageKey: true, url: true, type: true } });
    if (!doc || (!doc.storageKey && !doc.url)) throw new DomainError(404, "not_found", "Document not found.");
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "client.kyc_viewed", targetType: "Client", targetId: id, after: { documentId: docId, type: doc.type }, ip: meta.ip, userAgent: meta.userAgent });
    const location = doc.storageKey ? await presignPrivateGet(doc.storageKey) : doc.url!;
    return new Response(null, { status: 302, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  } catch (e) {
    return handleError(e);
  }
}
