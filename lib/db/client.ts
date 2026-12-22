import { tenantGuardExtension } from "@/lib/db/extension";
import { basePrisma } from "@/lib/db/base-client";

/** The request-scoped client: the shared base client behind the tenant guard. */
function makeClient() {
  return basePrisma.$extends(tenantGuardExtension());
}

type ExtendedPrisma = ReturnType<typeof makeClient>;

const globalForPrisma = globalThis as unknown as {
  prisma?: ExtendedPrisma;
};

export const prisma: ExtendedPrisma = globalForPrisma.prisma ?? makeClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
