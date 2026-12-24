import { basePrisma } from "@/lib/db/base-client";

/**
 * Audit log retention (console Settings → Compliance, `retention.auditLogYears`).
 * Audit rows are immutable; the database function `audit_purge_before`
 * (migration 20261223005000_audit_security) is the one sanctioned delete and
 * refuses anything younger than two years. It needs raw SQL, so it lives here
 * on the base client; only the daily retention job calls it.
 */
export async function purgeAuditLogBefore(cutoff: Date): Promise<number> {
  const rows = await basePrisma.$queryRaw<Array<{ n: bigint | number | null }>>`SELECT "audit_purge_before"((${cutoff}::timestamptz AT TIME ZONE 'UTC')::timestamp(3)) AS n`;
  return Number(rows[0]?.n ?? 0);
}
