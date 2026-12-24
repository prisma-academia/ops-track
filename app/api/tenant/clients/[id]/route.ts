import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, inTenantTransaction, tenantScope } from "@/lib/db/repositories";

const UpdateClientSchema = z.object({
  companyName: z.string().min(1).max(200).optional(),
  rcNumber: z.string().max(50).optional().nullable(),
  contactPerson: z.string().max(100).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  billingModel: z.enum(["PREPAID", "POSTPAID"]).optional(),
  creditLimit: z.number().min(0).optional(),
  billingCycleDays: z.number().min(1).max(365).optional(),
  /** FIN-001 (D-63): days from issue to due date. */
  paymentTermsDays: z.number().int().min(0).max(180).optional(),
  /** FIN-003 (D-64): days past due before the automatic credit hold. */
  holdAfterDays: z.number().int().min(1).max(90).optional(),
  /** COM-005: prepaid only; lets station devices cache a signed allowance and fuel offline. */
  offlineAllowance: z.boolean().optional(),
  approvalRequirement: z.enum(["MANAGER_ONLY", "CLIENT_ADMIN_ALWAYS", "OVER_THRESHOLD_ONLY"]).optional(),
  approvalThresholdLiters: z.number().min(0).optional().nullable(),
  dailyMaxLiters: z.number().min(0).optional().nullable(),
  allowedStationIds: z.array(z.string()).optional(),
});

/** A client account with its stations, vehicles, drivers, latest wallet entries, fills and invoices. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
  handler: async ({ params }) => ({ client: await clientsRepo(tenantScope()).detail(params.id) }),
});

/** Change a client's terms or details; `allowedStationIds` replaces the station list. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: UpdateClientSchema,
  handler: async ({ actor, body, params, meta }) => {
    const existing = await clientsRepo(tenantScope()).requireClient(params.id);
    const updated = await inTenantTransaction((scope) => clientsRepo(scope).update(existing, body));
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.update",
      tenantId: actor.tenantId,
      targetType: "Client",
      targetId: updated.id,
      before: existing as unknown as object,
      after: updated as unknown as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { client: updated };
  },
});
