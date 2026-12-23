import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { defineRoute } from "@/lib/api/define-route";
import { addKycDocument, missingKyc } from "@/lib/commercial/onboarding";

/** COM-001: the client's application: stage, documents, what's still missing. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => {
    const c = await prisma.client.findFirst({
      where: { id: actor.clientId, tenantId: actor.tenantId },
      select: { accountStage: true, stageReason: true, kycDocuments: { select: { id: true, type: true, number: true, uploadedAt: true }, orderBy: { uploadedAt: "asc" } } },
    });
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
