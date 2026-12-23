import { z } from "zod";
import { zWorkspaceUpload as zUploadedFile } from "@/lib/storage/file-ref-server";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

const UpdateDriverSchema = z.object({
  fullName: z.string().min(2).max(100).optional(),
  phone: z.string().min(5).max(30).optional(),
  licenseNumber: z.string().max(50).optional().nullable(),
  idCardPhotoUrl: zUploadedFile().optional().nullable(),
  driverPhotoUrl: zUploadedFile().optional().nullable(),
  isActive: z.boolean().optional(),
});

/** Change a client's driver; fields left out keep their value. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: UpdateDriverSchema,
  handler: async ({ actor, body, params, meta }) => {
    const { before, updated } = await clientsRepo(tenantScope()).updateDriver(params.id, params.driverId, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.driver.update",
      tenantId: actor.tenantId,
      targetType: "ClientDriver",
      targetId: updated.id,
      before: before as unknown as object,
      after: updated as unknown as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { driver: updated };
  },
});

/** Delete a driver, or switch it off when it has fills on record. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const outcome = await clientsRepo(tenantScope()).removeDriver(params.id, params.driverId);
    if (outcome === "deactivated") return { success: true, deactivated: true };
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.driver.delete",
      tenantId: actor.tenantId,
      targetType: "ClientDriver",
      targetId: params.driverId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { success: true };
  },
});
