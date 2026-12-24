import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { presignPrivateGet } from "@/lib/storage/s3";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

/** D-65: open a client's KYC document through a 5-minute signed link. Every view is audited. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  handler: async ({ actor, params, meta }) => {
    const { id, docId } = params;
    const doc = await clientsRepo(tenantScope()).kycDocument(id, docId);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "client.kyc_viewed", targetType: "Client", targetId: id, after: { documentId: docId, type: doc.type }, ip: meta.ip, userAgent: meta.userAgent });
    const location = doc.storageKey ? await presignPrivateGet(doc.storageKey) : doc.url!;
    return new Response(null, { status: 302, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  },
});
