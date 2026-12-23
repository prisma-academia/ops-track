import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { assertWithinPlanLimit } from "@/lib/billing/limits";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { clientStageFilter } from "@/lib/commercial/onboarding";
import { emailHasClientLogin } from "@/lib/client-portal/members";
import { clientsRepo, inTenantTransaction, tenantScope } from "@/lib/db/repositories";

const CreateBody = z.object({
  email: z.string().email(),
  companyName: z.string().min(1).max(200),
  rcNumber: z.string().max(50).optional().nullable(),
  contactPerson: z.string().max(100).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  billingModel: z.enum(["PREPAID", "POSTPAID"]).default("PREPAID"),
  creditLimit: z.number().min(0).default(0),
  billingCycleDays: z.number().min(1).max(365).default(30),
  approvalRequirement: z.enum(["MANAGER_ONLY", "CLIENT_ADMIN_ALWAYS", "OVER_THRESHOLD_ONLY"]).default("MANAGER_ONLY"),
  approvalThresholdLiters: z.number().min(0).optional().nullable(),
  dailyMaxLiters: z.number().min(0).optional().nullable(),
  allowedStationIds: z.array(z.string()).default([]),
});

/** Client accounts, newest first. ?page= for offset paging (else ?cursor=), ?stationId=, ?stage=, ?includeDetails=true. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
  handler: async ({ request }) => {
    const q = new URL(request.url).searchParams;
    const repo = clientsRepo(tenantScope());
    // COM-001: ?stage=applications (waiting or being prepared), or one account stage.
    const filter = { stationId: q.get("stationId"), accountStage: clientStageFilter(q.get("stage")), includeDetails: q.get("includeDetails") === "true" };
    if (q.has("page")) {
      const { page, take, skip } = parseOffsetPagination(q);
      const { totalCount, rows } = await repo.listPage(filter, { take, skip });
      return ok(rows, buildOffsetPageMeta(totalCount, page, take));
    }
    const { cursor, take } = parsePagination(q);
    const rows = await repo.listAfter(filter, { take, cursor });
    return ok(rows, buildPageMeta(rows, take));
  },
});

/** Open a client account (and the stations it may fuel at). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: CreateBody,
  handler: async ({ actor, body, meta }) => {
    await assertWithinPlanLimit(actor.tenantId, "clients");
    if (await clientsRepo(tenantScope()).findByEmail(body.email.toLowerCase())) {
      throw new DomainError(409, "email_taken", "Client email already exists in this tenant.");
    }
    // COM-003: the address may also be a client team member's login.
    if (await emailHasClientLogin(actor.tenantId, body.email)) {
      throw new DomainError(409, "member_email_taken", "That e-mail is already a login on another client account. Use another address.");
    }
    const client = await inTenantTransaction((scope) => clientsRepo(scope).create(body));
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.create",
      tenantId: actor.tenantId,
      targetType: "Client",
      targetId: client.id,
      after: { email: client.email, companyName: client.companyName, billingModel: client.billingModel } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { client };
  },
});
