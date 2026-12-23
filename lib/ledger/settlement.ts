import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { moneyString } from "@/lib/shared/money";
import type { SettlementLine } from "@/lib/fleet/settlement-formula";
import { postEvent } from "./events";
import { tripSettled } from "./posting-rules";

/**
 * DM-003 wiring: an approved trip settlement (final: it blocks reopening the
 * trip) posts once. Gross fee to transport cost; shortage and loss deductions
 * reduce product losses, other deductions reduce transport cost; the net is
 * owed to the transporter, or by them when deductions exceed the fee.
 */
export async function syncSettlement(settlementId: string) {
  const s = await prisma.tripSettlement.findUnique({ where: { id: settlementId }, select: { id: true, tenantId: true, transportId: true, transporterId: true, status: true, feeGross: true, lines: true, approvedAt: true, approvedById: true } });
  if (!s || s.status !== "APPROVED" || !s.approvedAt) return null;
  const lines = (s.lines ?? {}) as { deductions?: SettlementLine[] };
  const policy = await getTenantPolicy(s.tenantId);
  return postEvent(
    tripSettled({
      tripId: s.transportId,
      transporterId: s.transporterId ?? "own-fleet",
      gross: moneyString(String(s.feeGross)),
      deductions: (lines.deductions ?? []).map((d) => ({ cause: d.kind === "shortage" || d.kind === "loss" ? "shortage" : d.kind, amount: moneyString(d.amount) })),
    }),
    { tenantId: s.tenantId, businessDate: businessDateOf(s.approvedAt, policy.timezone), idempotencyKey: `trip-settlement:${s.id}`, sourceId: s.id, createdById: s.approvedById },
  );
}

/** After approval: post, but never fail the approval over it (\`npm run ledger:sync\` catches up). */
export async function postSettlementQuietly(settlementId: string) {
  try {
    await syncSettlement(settlementId);
  } catch (err) {
    logger.error({ err, settlementId }, "ledger_settlement_post_failed");
  }
}
