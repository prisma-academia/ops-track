import { ledgerSourcesRepo } from "@/lib/db/repositories/ledger-sources";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money } from "@/lib/shared/money";
import { clientFill } from "./posting-rules";
import { syncKeyedJournal } from "./keyed-sync";

/**
 * DM-003 wiring: client fills on account (and prepaid fills). A dispensed
 * fill posts rule `clientFill` once, keyed `client-fill:<order id>`: the
 * station day's client-account tender (Dr 1200 at the station) is moved onto
 * the client, so receivables and wallets carry the client as party. A voided
 * fill has its journal reversed. The billing model is read when the fill is
 * first posted; changing a client's model later does not repost old fills.
 * Runs from the outbox (ClientFillDispensed / ClientFillVoided) and from
 * `npm run ledger:sync`.
 */
export const clientFillKey = (orderId: string) => `client-fill:${orderId}`;

export async function syncClientFill(orderId: string) {
  const o = await ledgerSourcesRepo().clientFuelOrderForLedger(orderId);
  if (!o) return null;
  const amount = money(String(o.totalAmount));
  const dispensed = o.status === "DISPENSED" && amount.gt(0);
  const policy = await getTenantPolicy(o.tenantId);
  const when = o.dispensedAt ?? o.createdAt;
  const want = dispensed
    ? {
        rule: clientFill({
          amount: String(o.totalAmount), clientId: o.clientId, stationId: o.stationId, productCode: String(o.productType), litres: String(o.liters),
          prepaid: o.client.billingModel === "PREPAID", memo: `Fill ${o.id.slice(-8).toUpperCase()}`,
        }),
        businessDate: businessDateOf(when, policy.timezone),
        sourceId: o.id,
        createdById: o.managerId,
      }
    : null;
  return syncKeyedJournal(o.tenantId, clientFillKey(o.id), want, { reason: "Client fill voided", keepLive: true });
}

/** Outbox subscriber for ClientFillDispensed / ClientFillVoided. */
export async function ledgerClientFillEvent(event: { aggregateId: string | null }) {
  if (event.aggregateId) await syncClientFill(event.aggregateId);
}

/** Never fail the caller over the posting (`npm run ledger:sync` catches up). */
export async function postClientFillQuietly(orderId: string) {
  try {
    await syncClientFill(orderId);
  } catch (err) {
    logger.error({ err, orderId }, "ledger_client_fill_post_failed");
  }
}
