import { prisma } from "@/lib/db/client";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { asDate, DocPatch, requireSubjectWrite, serialise } from "@/lib/fleet/compliance-api";

type Ctx = { params: Promise<{ id: string }> };

async function load(request: Request, ctx: Ctx) {
  await requireCsrf(request);
  const actor = await requireTenantActor(undefined, "FLEET");
  const { id } = await ctx.params;
  const doc = await prisma.complianceDocument.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!doc) throw new DomainError(404, "not_found", "Document not found.");
  requireSubjectWrite(actor, doc);
  return { actor, doc };
}

/** FLT-007: renew or correct a document. A new expiry date re-arms the alerts. */
export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { actor, doc } = await load(request, ctx);
    const body = DocPatch.parse(await request.json());
    const expiresAt = body.expiresAt ? asDate(body.expiresAt) : undefined;
    const row = await prisma.complianceDocument.update({
      where: { id: doc.id },
      data: {
        ...(body.number !== undefined ? { number: body.number || null } : {}),
        ...(body.issuedAt !== undefined ? { issuedAt: body.issuedAt ? asDate(body.issuedAt) : null } : {}),
        ...(body.fileUrl !== undefined ? { fileUrl: body.fileUrl || null } : {}),
        ...(body.notes !== undefined ? { notes: body.notes || null } : {}),
        ...(expiresAt && expiresAt.getTime() !== doc.expiresAt.getTime() ? { expiresAt, alertedAt: null } : {}),
      },
    });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "fleet.compliance_document.update",
      tenantId: actor.tenantId,
      targetType: "ComplianceDocument",
      targetId: doc.id,
      before: { expiresAt: doc.expiresAt.toISOString().slice(0, 10) },
      after: { expiresAt: row.expiresAt.toISOString().slice(0, 10) },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(serialise(row));
  } catch (e) {
    return handleError(e);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  try {
    const { actor, doc } = await load(request, ctx);
    await prisma.complianceDocument.delete({ where: { id: doc.id } });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "fleet.compliance_document.delete",
      tenantId: actor.tenantId,
      targetType: "ComplianceDocument",
      targetId: doc.id,
      before: { type: doc.type, expiresAt: doc.expiresAt.toISOString().slice(0, 10) },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ deleted: true });
  } catch (e) {
    return handleError(e);
  }
}
