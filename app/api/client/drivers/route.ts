import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { clientPortalRepo, tenantScope } from "@/lib/db/repositories";

const CreateDriverSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().min(5).max(30),
  licenseNumber: z.string().max(50).optional().nullable(),
});

/** The account's active drivers. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => ({ drivers: await clientPortalRepo(tenantScope(), actor.clientId).listActiveDrivers() }),
});

/** Add a driver to the account. */
export const POST = defineRoute({
  auth: { kind: "client", can: "fleet" },
  body: CreateDriverSchema,
  handler: async ({ actor, body }) => ({ driver: await clientPortalRepo(tenantScope(), actor.clientId).createDriver(body) }),
});
