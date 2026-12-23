import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { moneyString, sumMoney } from "@/lib/shared/money";
import { postEvent } from "./events";
import { invoicePayment, prepaidTopUp } from "./posting-rules";

/**
 * DM-003 wiring: a client's online payment, from the wallet ledger rows it
 * created. The part that paid down debt settles receivables (Dr bank / Cr
 * 1200); the rest is wallet credit the business owes back in fuel (Dr bank /
 * Cr 2100). Idempotent per payment reference.
 */
export async function syncClientPayment(tenantId: string, reference: string) {
  const rows = await prisma.clientWalletLedger.findMany({
    where: { tenantId, reference, type: { in: ["PAYSTACK_DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT"] } },
    select: { clientId: true, type: true, amount: true, createdAt: true },
  });
  if (!rows.length) return [];
  const clientId = rows[0].clientId;
  const policy = await getTenantPolicy(tenantId);
  const businessDate = businessDateOf(rows[0].createdAt, policy.timezone);
  const deposit = sumMoney(rows.filter((r) => r.type === "PAYSTACK_DEPOSIT").map((r) => String(r.amount)));
  const debt = sumMoney(rows.filter((r) => r.type !== "PAYSTACK_DEPOSIT").map((r) => String(r.amount)));
  const posted = [];
  if (debt.gt(0)) {
    posted.push(await postEvent(invoicePayment({ amount: moneyString(debt), clientId }), { tenantId, businessDate, idempotencyKey: `client-payment:${reference}:receivable`, sourceId: reference }));
  }
  if (deposit.gt(0)) {
    posted.push(await postEvent(prepaidTopUp({ amount: moneyString(deposit), clientId }), { tenantId, businessDate, idempotencyKey: `client-payment:${reference}:wallet`, sourceId: reference }));
  }
  return posted;
}

/** After the payment commits: post, but never fail the webhook over it (\`npm run ledger:sync\` catches up). */
export async function postClientPaymentQuietly(tenantId: string, reference: string) {
  try {
    await syncClientPayment(tenantId, reference);
  } catch (err) {
    logger.error({ err, reference }, "ledger_client_payment_post_failed");
  }
}
