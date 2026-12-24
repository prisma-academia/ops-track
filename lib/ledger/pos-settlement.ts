import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, fromDbDate } from "@/lib/shared/time";
import { money, moneyString } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { posSettled } from "./posting-rules";

/**
 * FIN-007 / FIN-008: a bank credit matched to a station's POS takings clears
 * the POS settlement receivable the station day booked, and what the
 * acquirer kept goes to bank and card charges (6010).
 *
 * The ledger is made to match the statement line as it is now: a line
 * matched as POS_SETTLEMENT has exactly one live journal, keyed by when it
 * was matched (so an undo and a new match post afresh); any other line has
 * none (an undo reverses it, dated today). Takings from before the ledger
 * cut-over are not posted: the opening balances don't carry them in 1150.
 */
export async function syncPosSettlement(lineId: string) {
  const line = await records.bankStatementLine(lineId, { id: true, tenantId: true, status: true, matchKind: true, matchDetail: true, matchedAt: true, matchedById: true, amount: true, valueDate: true });
  if (!line) return { posted: null as string | null, reversed: 0 };
  const live = await prisma.journal.findMany({
    where: { tenantId: line.tenantId, sourceType: "PosSettlement", sourceId: line.id, status: "POSTED", reversalOfId: null },
    select: { id: true, idempotencyKey: true },
  });

  const detail = (line.matchDetail ?? {}) as { stationId?: string; saleDate?: string; expected?: number; label?: string };
  const wanted = line.status === "MATCHED" && line.matchKind === "POS_SETTLEMENT" && detail.stationId && line.matchedAt
    ? `pos-settlement:${line.id}:${line.matchedAt.getTime()}`
    : null;

  const policy = await getTenantPolicy(line.tenantId);
  let reversed = 0;
  for (const j of live) {
    if (j.idempotencyKey === wanted) continue;
    await reverseJournal({ tenantId: line.tenantId, journalId: j.id, reason: "POS settlement match undone", businessDate: businessDateOf(new Date(), policy.timezone) });
    reversed++;
  }
  if (!wanted) return { posted: null, reversed };
  if (live.some((j) => j.idempotencyKey === wanted)) return { posted: live.find((j) => j.idempotencyKey === wanted)!.id, reversed };

  const tenant = await prisma.tenant.findUnique({ where: { id: line.tenantId }, select: { ledgerCutoverDate: true } });
  const cutover = tenant?.ledgerCutoverDate?.toISOString().slice(0, 10);
  if (cutover && detail.saleDate && detail.saleDate < cutover) return { posted: null, reversed };

  const received = money(String(line.amount));
  const expected = detail.expected != null ? money(String(detail.expected)) : received;
  if (!received.gt(0)) return { posted: null, reversed };
  const posted = await postEvent(
    posSettled({ stationId: detail.stationId!, expected: moneyString(expected), received: moneyString(received), memo: detail.saleDate ? `Takings of ${detail.saleDate}` : null }),
    {
      tenantId: line.tenantId,
      businessDate: fromDbDate(line.valueDate),
      idempotencyKey: wanted,
      sourceId: line.id,
      createdById: line.matchedById,
      description: detail.label ? `POS settled: ${detail.label}`.slice(0, 300) : undefined,
    },
  );
  return { posted: posted?.id ?? null, reversed };
}

/** After a match or an undo: post (or reverse), but never fail the reconciliation over it. */
export async function postPosSettlementQuietly(lineId: string) {
  try {
    await syncPosSettlement(lineId);
  } catch (err) {
    logger.error({ err, lineId }, "ledger_pos_settlement_post_failed");
  }
}
