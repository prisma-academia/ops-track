import { basePrisma } from "@/lib/db/base-client";
import type { Prisma } from "@/lib/generated/prisma/client";

/**
 * TEN-004: the hard delete of one workspace (todov1/23 §3.4, todov1/10 §4).
 *
 * This is the one place that removes a tenant. It uses the base client because
 * it needs two things the tenant guard rightly refuses: transaction-local
 * settings (`opstrack.ledger_purge` / `opstrack.audit_purge`, which let the
 * immutability triggers allow this delete) and catalogue queries to order the
 * delete. Only lib/tenant/deletion.ts calls it, from the worker job.
 *
 * In one transaction:
 *   1. lock the tenant row and re-check it is PENDING_DELETION and due (a
 *      cancel that won the lock leaves nothing to do),
 *   2. copy every issued platform invoice (with its lines and payments) into
 *      RetainedBillingInvoice, kept for 6 years after the period (FIRS/NRS
 *      retention). The buyer is anonymised unless the console's retention
 *      policy keeps the buyer's name and TIN (Q4: only if tax rules need it,
 *      off by default; lib/platform/dsr-retention-policy.ts),
 *   3. delete rows of tenant tables that other tenant tables reference with
 *      ON DELETE RESTRICT, referencing side first (Postgres checks RESTRICT
 *      before the cascade from the tenant reaches the referencing row),
 *   4. delete the tenant; everything else cascades. ActivityLog rows stay
 *      with their tenantId (Q13: a plain column since migration
 *      20261231004000, no foreign key), so the audit trail still shows which
 *      workspace each row came from.
 *   5. platform rows that hold the tenant id as a plain column (no foreign
 *      key) are removed too: outbox events (their payloads can carry names
 *      and numbers) and the console's staff notes about the workspace.
 */
/** Q13: the default; the console setting (Settings → Compliance, retention.recordYears) is passed in by the job. */
export const DEFAULT_RETENTION_YEARS = 6;
export const DELETED_BUYER_LABEL = "Deleted workspace";

export type PurgeResult = { deleted: true; retainedInvoices: number; exportKeys: string[] } | { deleted: false; reason: string };

type Tx = Prisma.TransactionClient;

function addYears(d: Date, years: number) {
  const out = new Date(d);
  out.setUTCFullYear(out.getUTCFullYear() + years);
  return out;
}

/** Tenant tables (with a tenantId column) referenced by another tenant table with ON DELETE RESTRICT, as [child, parent] pairs. */
async function restrictEdges(tx: Tx): Promise<Array<{ child: string; parent: string }>> {
  return tx.$queryRaw<Array<{ child: string; parent: string }>>`
    SELECT DISTINCT c.relname AS child, p.relname AS parent
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_class p ON p.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype = 'f' AND k.confdeltype = 'r' AND n.nspname = current_schema()
      AND c.oid <> p.oid
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenantId' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = p.oid AND a.attname = 'tenantId' AND NOT a.attisdropped)`;
}

/** Children before parents (pure). Tables in a RESTRICT cycle come last, in name order. */
export function deleteOrder(edges: ReadonlyArray<{ child: string; parent: string }>): string[] {
  const tables = new Set<string>();
  for (const e of edges) tables.add(e.child).add(e.parent);
  // A table can go once no remaining table references it with RESTRICT.
  const referencedBy = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!referencedBy.has(e.parent)) referencedBy.set(e.parent, new Set());
    referencedBy.get(e.parent)!.add(e.child);
  }
  const order: string[] = [];
  const left = new Set(tables);
  while (left.size) {
    const ready = [...left].filter((t) => ![...(referencedBy.get(t) ?? [])].some((c) => left.has(c))).sort();
    if (!ready.length) {
      order.push(...[...left].sort());
      break;
    }
    for (const t of ready) {
      order.push(t);
      left.delete(t);
    }
  }
  return order;
}

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * TEN-004: retained invoices whose retention period has ended are removed
 * (todov1/23 §3.4: kept 6 years after the period, then deleted). Returns the
 * number removed. Batched so one run never holds a long lock.
 */
export async function purgeExpiredRetainedInvoices(now: Date, batch = 500): Promise<number> {
  const due = await basePrisma.retainedBillingInvoice.findMany({ where: { retainUntil: { lte: now } }, select: { id: true }, orderBy: { retainUntil: "asc" }, take: batch });
  if (!due.length) return 0;
  const { count } = await basePrisma.retainedBillingInvoice.deleteMany({ where: { id: { in: due.map((d) => d.id) }, retainUntil: { lte: now } } });
  return count;
}

/** Q4: what the retained invoices say about the buyer. */
export type RetainedBuyerPolicy = { keepBuyerIdentity: boolean };

export async function purgeTenant(tenantId: string, now: Date, buyer: RetainedBuyerPolicy = { keepBuyerIdentity: false }, retentionYears: number = DEFAULT_RETENTION_YEARS): Promise<PurgeResult> {
  return basePrisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('opstrack.ledger_purge', 'on', true), set_config('opstrack.audit_purge', 'on', true)`;
      const locked = await tx.$queryRaw<Array<{ status: string; deletionDueAt: Date | null }>>`SELECT "status"::text AS status, "deletionDueAt" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const row = locked[0];
      if (!row) return { deleted: false, reason: "The workspace no longer exists." };
      if (row.status !== "PENDING_DELETION") return { deleted: false, reason: `The workspace is ${row.status.toLowerCase()}, not waiting for deletion.` };
      if (!row.deletionDueAt || row.deletionDueAt > now) return { deleted: false, reason: "The cooling-off period has not ended." };

      const invoices = await tx.billingInvoice.findMany({
        where: { tenantId, number: { not: null } },
        include: { lines: true, attempts: true },
      });
      if (invoices.length) {
        // Q4: the buyer's name and TIN stay on kept invoices only when the policy says tax rules need them.
        const identity = buyer.keepBuyerIdentity
          ? {
              name: (await tx.tenant.findFirst({ where: { id: tenantId }, select: { name: true } }))?.name ?? DELETED_BUYER_LABEL,
              tin: (await tx.tenantTaxProfile.findFirst({ where: { tenantId }, select: { tin: true } }))?.tin ?? null,
            }
          : { name: DELETED_BUYER_LABEL, tin: null };
        await tx.retainedBillingInvoice.createMany({
          skipDuplicates: true,
          data: invoices.map((inv) => ({
            id: inv.id,
            number: inv.number,
            formerTenantId: tenantId,
            buyerLabel: identity.name,
            buyerTin: identity.tin,
            kind: inv.kind,
            status: inv.status,
            currency: inv.currency,
            subtotalKobo: inv.subtotalKobo,
            vatKobo: inv.vatKobo,
            totalKobo: inv.totalKobo,
            amountPaidKobo: inv.amountPaidKobo,
            periodStart: inv.periodStart,
            periodEnd: inv.periodEnd,
            issuedAt: inv.issuedAt,
            dueAt: inv.dueAt,
            paidAt: inv.paidAt,
            voidedAt: inv.voidedAt,
            lines: inv.lines.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unitKobo: l.unitKobo.toString(), amountKobo: l.amountKobo.toString() })),
            payments: inv.attempts.map((a) => ({ reference: a.reference, providerTxnId: a.providerTxnId, provider: a.provider, status: a.status, amountKobo: a.amountKobo.toString(), amountReceivedKobo: a.amountReceivedKobo.toString(), paidAt: a.paidAt?.toISOString() ?? null })),
            originalCreatedAt: inv.createdAt,
            retainUntil: addYears(inv.periodEnd ?? inv.issuedAt ?? inv.createdAt, retentionYears),
          })),
        });
      }

      const exportKeys = (await tx.workspaceExport.findMany({ where: { tenantId, objectKey: { not: null } }, select: { objectKey: true } })).map((e) => e.objectKey!);

      for (const table of deleteOrder(await restrictEdges(tx))) {
        await tx.$executeRawUnsafe(`DELETE FROM ${quoteIdent(table)} WHERE "tenantId" = $1`, tenantId);
      }
      // Console switches set for this workspace mean nothing once it is gone.
      await tx.featureFlag.deleteMany({ where: { tenantId } });
      // TEN-004: rows keyed by a plain tenant id (no cascade reaches them).
      await tx.outboxEvent.deleteMany({ where: { tenantId } });
      await tx.platformNote.deleteMany({ where: { tenantId } });
      await tx.tenant.delete({ where: { id: tenantId } });
      return { deleted: true, retainedInvoices: invoices.length, exportKeys };
    },
    { timeout: 10 * 60_000, maxWait: 30_000 },
  );
}
