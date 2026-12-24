import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { lodgementCleared, lodgementMade } from "./posting-rules";

/**
 * FIN-007 / D-53: lodgements in the books. The station day puts cash tenders
 * in cash on hand (1000); a lodgement moves them on:
 *
 *   recorded (or disputed)  Dr cash in transit 1010 / Cr cash on hand 1000   key lodgement:<id>:made
 *   confirmed by the bank   Dr bank 1100 / Cr cash in transit 1010           key lodgement:<id>:cleared
 *   voided                  the "made" journal is reversed (dated the void)
 *
 * Safe drops don't post: the money is still cash on hand, only in the safe.
 * Like the other syncs, the ledger is made to match the lodgement as it is
 * now, so running it again changes nothing.
 */
export async function syncLodgement(cashMovementId: string) {
  const m = await records.cashMovement(cashMovementId, { id: true, tenantId: true, stationId: true, type: true, status: true, amount: true, occurredAt: true, decidedAt: true, decidedById: true, recordedById: true, reference: true });
  if (!m || m.type !== "LODGEMENT" || !money(String(m.amount)).gt(0)) return { made: null, cleared: null, reversed: false };
  const policy = await getTenantPolicy(m.tenantId);
  const tz = policy.timezone;
  const memo = m.reference ? `Slip ${m.reference}` : undefined;

  if (m.status === "VOIDED") {
    const live = await prisma.journal.findFirst({ where: { tenantId: m.tenantId, idempotencyKey: `lodgement:${m.id}:made`, status: "POSTED" }, select: { id: true } });
    if (!live) return { made: null, cleared: null, reversed: false };
    await reverseJournal({
      tenantId: m.tenantId,
      journalId: live.id,
      reason: "Lodgement voided",
      createdById: m.decidedById,
      businessDate: businessDateOf(m.decidedAt ?? new Date(), tz),
    });
    return { made: null, cleared: null, reversed: true };
  }

  const made = await postEvent(lodgementMade({ stationId: m.stationId, amount: String(m.amount) }), {
    tenantId: m.tenantId,
    businessDate: businessDateOf(m.occurredAt, tz),
    idempotencyKey: `lodgement:${m.id}:made`,
    sourceId: m.id,
    createdById: m.recordedById,
    description: memo ? `Lodgement to bank (${memo})` : undefined,
  });
  let cleared = null;
  if (m.status === "CONFIRMED") {
    cleared = await postEvent(lodgementCleared({ stationId: m.stationId, amount: String(m.amount) }), {
      tenantId: m.tenantId,
      businessDate: businessDateOf(m.decidedAt ?? new Date(), tz),
      idempotencyKey: `lodgement:${m.id}:cleared`,
      sourceId: m.id,
      createdById: m.decidedById,
      description: memo ? `Lodgement cleared (${memo})` : undefined,
    });
  }
  return { made: made?.id ?? null, cleared: cleared?.id ?? null, reversed: false };
}

/** After a lodgement is recorded or decided: post, but never fail the action over it (`npm run ledger:sync` catches up). */
export async function postLodgementQuietly(cashMovementId: string) {
  try {
    await syncLodgement(cashMovementId);
  } catch (err) {
    logger.error({ err, cashMovementId }, "ledger_lodgement_post_failed");
  }
}
