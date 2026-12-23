import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireClientActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { addKycDocument, missingKyc } from "@/lib/commercial/onboarding";

/** COM-001: the client's application: stage, documents, what's still missing. */
export async function GET() {
  try {
    const actor = await requireClientActor();
    const c = await prisma.client.findFirst({
      where: { id: actor.clientId, tenantId: actor.tenantId },
      select: { accountStage: true, stageReason: true, kycDocuments: { select: { id: true, type: true, number: true, uploadedAt: true }, orderBy: { uploadedAt: "asc" } } },
    });
    return ok({ ...c, missing: missingKyc((c?.kycDocuments ?? []).map((d) => d.type)) });
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({
  type: z.enum(["CAC_CERTIFICATE", "TIN", "DIRECTOR_ID", "OTHER"]),
  key: z.string().max(300),
  number: z.string().trim().max(60).optional(),
});

/** Add a document uploaded through /api/client/kyc/upload. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireClientActor();
    const body = Body.parse(await request.json());
    const doc = await addKycDocument({ tenantId: actor.tenantId, clientId: actor.clientId, type: body.type, storageKey: body.key, number: body.number });
    return ok({ document: { id: doc.id, type: doc.type, number: doc.number, uploadedAt: doc.uploadedAt } });
  } catch (e) {
    return handleError(e);
  }
}
