import { prisma } from "@/lib/db/client";
import { netTransferLitres } from "@/lib/inventory/transfers";

/**
 * INV-002 (US-5.3): product can be discharged into a tank while its session
 * is open. Litres sold between two readings are then
 *
 *   previous reading + litres received in between − this reading
 *
 * Receipts are timed by when the after-dip was recorded (dischargedAt).
 * INV-003: inter-station transfers count the same way (in − out), so a
 * transfer out doesn't show up as litres sold.
 */

type Db = Pick<typeof prisma, "waybillDipping" | "stockTransfer">;

export async function receiptLitres(db: Db, input: { tenantId: string; tankId: string; after: Date; upTo: Date }): Promise<number> {
  const rows = await db.waybillDipping.findMany({
    where: { tenantId: input.tenantId, tankId: input.tankId, afterLiters: { not: null }, dischargedAt: { gt: input.after, lte: input.upTo } },
    select: { beforeLiters: true, afterLiters: true },
  });
  const waybills = rows.reduce((sum, r) => sum + (Number(r.afterLiters) - Number(r.beforeLiters)), 0);
  return waybills + (await netTransferLitres(db, input));
}

/** Same sum over rows already loaded (admin lists). */
export function receiptLitresFromRows(
  rows: { tankId: string; beforeLiters: unknown; afterLiters: unknown; dischargedAt: Date | null }[],
  tankId: string,
  after: Date,
  upTo: Date,
): number {
  return rows
    .filter((r) => r.tankId === tankId && r.afterLiters != null && r.dischargedAt && r.dischargedAt > after && r.dischargedAt <= upTo)
    .reduce((sum, r) => sum + (Number(r.afterLiters) - Number(r.beforeLiters)), 0);
}

/** The time window a closing covers: from the previous reading (or the session's opening) to this one. */
export function closingWindow(session: { openedAt: Date; closings: { id: string; recordedAt: Date }[] }, closingId: string) {
  const sorted = [...session.closings].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const idx = sorted.findIndex((c) => c.id === closingId);
  const to = idx >= 0 ? sorted[idx].recordedAt : new Date();
  const from = idx > 0 ? sorted[idx - 1].recordedAt : session.openedAt;
  return { from, to };
}
