import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { CreateDsr, DsrQuery, createDsr, listDsrs } from "@/lib/platform/dsr";

/** CON-012: data subject requests (export / delete), due 30 days after receipt. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  query: DsrQuery,
  handler: async ({ query }) => listDsrs(query),
});

export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: CreateDsr,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const r = await createDsr(actor.userId, body);
    // The person's contact details stay on the request, not in the audit row.
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "dsr.create", tenantId: r.tenantId, targetType: "DataSubjectRequest", targetId: r.id, after: { reference: r.reference, type: r.type, subjectKind: r.subjectKind, dueAt: r.dueAt }, ip: meta.ip, userAgent: meta.userAgent });
    return r;
  },
});
