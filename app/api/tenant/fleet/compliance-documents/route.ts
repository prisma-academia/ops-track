import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS, AuthError } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { asDate, assertSubject, DocInput, requireSubjectWrite, serialise } from "@/lib/fleet/compliance-api";

/** FLT-007: compliance documents for one truck (?truckId=) or one driver (?driverId=). */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(undefined, "FLEET");
    const q = new URL(request.url).searchParams;
    const truckId = q.get("truckId");
    const driverId = q.get("driverId");
    if (!!truckId === !!driverId) throw new DomainError(400, "validation_error", "Pass truckId or driverId.");
    const read = truckId ? PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key : PERMISSIONS.TENANT_FLEET_DRIVERS_READ.key;
    if (!hasPermission(actor, read)) throw new AuthError(403, "Forbidden.");
    const rows = await prisma.complianceDocument.findMany({
      where: { tenantId: actor.tenantId, ...(truckId ? { truckId } : { driverId: driverId! }) },
      orderBy: [{ type: "asc" }, { expiresAt: "desc" }],
    });
    return ok(rows.map((r) => serialise(r)));
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(undefined, "FLEET");
    const body = DocInput.parse(await request.json());
    requireSubjectWrite(actor, body);
    await assertSubject(actor.tenantId, body);
    const row = await prisma.complianceDocument.create({
      data: {
        tenantId: actor.tenantId,
        type: body.type,
        truckId: body.truckId ?? null,
        driverId: body.driverId ?? null,
        number: body.number || null,
        issuedAt: body.issuedAt ? asDate(body.issuedAt) : null,
        expiresAt: asDate(body.expiresAt),
        fileUrl: body.fileUrl || null,
        notes: body.notes || null,
        createdById: actor.userId,
      },
    });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "fleet.compliance_document.create",
      tenantId: actor.tenantId,
      targetType: "ComplianceDocument",
      targetId: row.id,
      after: { type: row.type, truckId: row.truckId, driverId: row.driverId, expiresAt: body.expiresAt },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(serialise(row));
  } catch (e) {
    return handleError(e);
  }
}
