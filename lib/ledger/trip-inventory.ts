import { ledgerSourcesRepo } from "@/lib/db/repositories/ledger-sources";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money, moneyString, quantity, roundMoney, type Money } from "@/lib/shared/money";
import { productLifted, stationReceipt, transitLoss } from "./posting-rules";
import { liveKeysFor, syncKeyedJournal, type KeyedWant } from "./keyed-sync";

/**
 * DM-003 wiring (FLT-008-x: FIN owns these postings; fleet calls
 * `postTripInventoryQuietly` after a trip changes). One trip, three facts,
 * each kept to exactly one live journal by `syncKeyedJournal`:
 *
 *   product lifted   Dr in transit 1310 / Cr supplier prepayments 1400, or
 *                    payables 2000 when nothing was paid on the order yet
 *                    (1400 vs 2000 as built), at litres carried x order
 *                    landed cost (price + loading per litre).
 *                    Key `trip-lifted:<tripId>`. Posted once the trip
 *                    loaded (or departed, or finished); a cancelled trip has
 *                    it reversed.
 *   station receipt  per drop into one of the tenant's own stations (FLT-004
 *                    transfer) with litres received: Dr station inventory
 *                    1300 / Cr 1310. Key `trip-receipt:<deliveryId>`.
 *   transit loss     once the trip is completed (or lost), the litres lost
 *                    (loss logs plus received-short, `Transport.litersLost`):
 *                    Dr product losses 5200 / Cr 1310. Key
 *                    `trip-transit-loss:<tripId>`. A shortage the transporter
 *                    pays back comes off 5200 when the trip settles
 *                    (`tripSettled`), so it is not charged to 1220 here.
 *
 * Changed figures reverse the old journal and post the new one. A trip with
 * no order (no cost) posts nothing. Drops to customers are sales and are not
 * posted here (their litres stay in 1310 until that posting exists).
 * Worker-safe (no next/* imports); `npm run ledger:sync` catches up.
 */
export const tripLiftedKey = (tripId: string) => `trip-lifted:${tripId}`;
export const tripReceiptKey = (deliveryId: string) => `trip-receipt:${deliveryId}`;
export const tripTransitLossKey = (tripId: string) => `trip-transit-loss:${tripId}`;

const LIFTED_STATUSES = new Set(["COMPLETED", "LOSS"]);
const value = (litres: string, unit: Money) => moneyString(roundMoney(quantity(litres).times(unit)));

export async function syncTripInventory(tripId: string) {
  const t = await ledgerSourcesRepo().transportForLedger(tripId);
  if (!t) return null;
  const order = t.order;
  const unit = order ? money(String(order.pricePerLitre)).plus(money(String(order.loadingCostPerLitre))) : money(0);
  const policy = await getTenantPolicy(t.tenantId);
  const date = (d: Date) => businessDateOf(d, policy.timezone);
  const product = String(t.productType ?? order?.productType ?? "PMS");
  const priced = !!order && unit.gt(0);
  const lifted = priced && t.status !== "CANCELLED" && (!!t.loadedAt || !!t.departedAt || LIFTED_STATUSES.has(t.status));

  // Product lifted.
  const liftWant: KeyedWant | null = lifted
    ? {
        rule: productLifted({
          landedCost: value(String(t.litersCarried), unit), litres: String(t.litersCarried), supplierId: order!.supplierId,
          tripId: t.id, orderId: order!.id, productCode: product, prepaid: money(String(order!.paymentPaid)).gt(0),
        }),
        businessDate: date(t.loadedAt ?? t.departedAt ?? t.createdAt),
        sourceId: t.id,
        description: `Product lifted: ${Number(t.litersCarried).toLocaleString("en-NG")} L ${product}`,
      }
    : null;
  const lift = await syncKeyedJournal(t.tenantId, tripLiftedKey(t.id), liftWant, { reason: t.status === "CANCELLED" ? "Trip cancelled" : "Trip figures changed" });

  // Station receipts (drops into own stations).
  const wantedReceipts = new Set<string>();
  let receipts = 0;
  for (const d of lifted ? t.deliveries : []) {
    if (!d.isTransfer || !d.stationId) continue;
    const alloc = d.waybillAllocations.find((a) => a.stationId === d.stationId && a.litersReceived !== null);
    const received = d.litersReceived ?? alloc?.litersReceived ?? null;
    if (received === null || !quantity(String(received)).gt(0)) continue;
    const key = tripReceiptKey(d.id);
    wantedReceipts.add(key);
    const r = await syncKeyedJournal(t.tenantId, key, {
      rule: stationReceipt({ value: value(String(received), unit), litres: String(received), stationId: d.stationId, tripId: t.id, productCode: product }),
      businessDate: date(alloc?.deliveredAt ?? t.arrivedAt ?? t.completedAt ?? d.updatedAt),
      sourceId: t.id,
      description: `Station receipt: ${Number(received).toLocaleString("en-NG")} L ${product}`,
    }, { reason: "Litres received changed" });
    if (r.posted) receipts++;
  }
  // Receipts posted earlier for drops that no longer qualify (deleted, re-pointed, trip cancelled).
  const stale = (await liveKeysFor(t.tenantId, "trip-receipt:", t.id)).map((k) => k.split(":").slice(0, 2).join(":")).filter((k) => !wantedReceipts.has(k));
  for (const key of new Set(stale)) await syncKeyedJournal(t.tenantId, key, null, { reason: "Drop no longer received at an own station" });

  // Transit loss, once the trip is finished.
  const lost = String(t.litersLost);
  const lossWant: KeyedWant | null = lifted && LIFTED_STATUSES.has(t.status) && quantity(lost).gt(0)
    ? {
        rule: transitLoss({ value: value(lost, unit), litres: lost, tripId: t.id, productCode: product, chargedTo: "company" }),
        businessDate: date(t.completedAt ?? t.arrivedAt ?? t.createdAt),
        sourceId: t.id,
        description: `Transit loss: ${Number(lost).toLocaleString("en-NG")} L ${product}`,
      }
    : null;
  const loss = await syncKeyedJournal(t.tenantId, tripTransitLossKey(t.id), lossWant, { reason: "Trip loss figures changed" });

  return { priced, lifted: !!lift.posted || lift.kept, receiptsPosted: receipts, lossPosted: !!loss.posted || loss.kept };
}

/** Fleet calls this after a trip changes (loaded, drop received, completed, cancelled). Never throws. */
export async function postTripInventoryQuietly(tripId: string) {
  try {
    await syncTripInventory(tripId);
  } catch (err) {
    logger.error({ err, tripId }, "ledger_trip_inventory_post_failed");
  }
}
