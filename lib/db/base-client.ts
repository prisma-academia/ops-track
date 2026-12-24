import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { env } from "@/lib/env";

/**
 * The one Prisma client (and connection pool) per process (H-7).
 * `lib/db/client.ts` wraps it with the tenant guard; the guard's own context
 * lookups (`resolve-context.ts`) read Session/Tenant through this base so they
 * neither recurse into the guard nor open a second pool.
 * Request code must import `prisma` from `lib/db/client`, never this file.
 */
// DATABASE_POOL_MAX: per-instance pool size (size against pgbouncer; tests use 1).
const poolMax = Number(process.env.DATABASE_POOL_MAX ?? "") || undefined;

function makeBase() {
  const adapter = new PrismaPg({ connectionString: env.DATABASE_URL, ...(poolMax ? { max: poolMax } : {}) });
  return new PrismaClient({
    adapter,
    // SEC-005: credential hashes are never returned unless a query opts in
    // with `omit: { passwordHash: false }` (login / password change only).
    omit: {
      // ID-005: authenticator seeds and recovery hashes likewise stay out of default reads.
      platformUser: { passwordHash: true, mfaSecretEnc: true, mfaRecoveryHashes: true },
      tenantUser: { passwordHash: true, mfaSecretEnc: true, mfaRecoveryHashes: true },
      client: { passwordHash: true },
      // COM-003: client team members' password and set-password link hashes.
      clientMember: { passwordHash: true, inviteTokenHash: true },
      // COM-002: driver PIN hashes and rotating-code seeds.
      clientDriver: { pinCodeHash: true, authSecretEnc: true },
      // FLT-012: transporter portal logins' password and set-password link hashes.
      transporterMember: { passwordHash: true, inviteTokenHash: true },
    },
    log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

const globalForBase = globalThis as unknown as { opstrackBasePrisma?: ReturnType<typeof makeBase> };

// Reuse across dev hot reloads so each edit does not open another pool.
export const basePrisma = globalForBase.opstrackBasePrisma ?? makeBase();
if (env.NODE_ENV !== "production") globalForBase.opstrackBasePrisma = basePrisma;
