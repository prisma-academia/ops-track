import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { addKycDocument, missingKyc } from "@/lib/commercial/onboarding";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

/** COM-001: the client's application: stage, documents, what's still missing. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => {
    const c = await clientPortalRepo(tenantScope(), actor.clientId).kycApplication();
    return { ...c, missing: missingKyc((c?.kycDocuments ?? []).map((d) => d.type)) };
  },
});

/** Add a document uploaded through /api/client/kyc/upload. */
export const POST = defineRoute({
  auth: { kind: "client", can: "account" },
  body: z.object({
    type: z.enum(["CAC_CERTIFICATE", "TIN", "DIRECTOR_ID", "OTHER"]),
    key: z.string().max(300),
    number: z.string().trim().max(60).optional(),
  }),
  handler: async ({ actor, body }) => {
    const doc = await addKycDocument({ tenantId: actor.tenantId, clientId: actor.clientId, type: body.type, storageKey: body.key, number: body.number });
    return { document: { id: doc.id, type: doc.type, number: doc.number, uploadedAt: doc.uploadedAt } };
  },
});
