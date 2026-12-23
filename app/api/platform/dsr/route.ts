import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { CreateDsr, DsrQuery, createDsr, listDsrs } from "@/lib/platform/dsr";

/** CON-012: data subject requests (export / delete), due 30 days after receipt. */
export async function GET(request: Request) {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
    const q = DsrQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    return ok(await listDsrs(q));
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
    const body = CreateDsr.parse(await request.json());
    const r = await createDsr(actor.userId, body);
    const meta = requestMeta(request);
    // The person's contact details stay on the request, not in the audit row.
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "dsr.create", tenantId: r.tenantId, targetType: "DataSubjectRequest", targetId: r.id, after: { reference: r.reference, type: r.type, subjectKind: r.subjectKind, dueAt: r.dueAt }, ip: meta.ip, userAgent: meta.userAgent });
    return ok(r, undefined, 201);
  } catch (e) {
    return handleError(e);
  }
}
