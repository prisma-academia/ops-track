import { z } from "zod";
import { zWorkspaceUpload as zUploadedFile } from "@/lib/storage/file-ref-server";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

const CreateDriverSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().min(5).max(30),
  licenseNumber: z.string().max(50).optional().nullable(),
  idCardPhotoUrl: zUploadedFile().optional().nullable(),
  driverPhotoUrl: zUploadedFile().optional().nullable(),
});

/** Every driver on a client account, newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
  handler: async ({ params }) => {
    const repo = clientsRepo(tenantScope());
    await repo.requireClient(params.id);
    return { drivers: await repo.listDrivers(params.id) };
  },
});

/** Add a driver to a client account. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  body: CreateDriverSchema,
  handler: async ({ actor, body, params, meta }) => {
    const repo = clientsRepo(tenantScope());
    await repo.requireClient(params.id);
    const driver = await repo.createDriver(params.id, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "client.driver.create",
      tenantId: actor.tenantId,
      targetType: "ClientDriver",
      targetId: driver.id,
      after: driver as unknown as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { driver };
  },
});
