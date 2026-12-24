import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { moneyString, sumMoney } from "@/lib/shared/money";
import { postEvent } from "./events";
import { clientCreditApplied, invoicePayment, prepaidTopUp } from "./posting-rules";

/**
 * DM-003 wiring: a recorded client payment, from the wallet ledger rows it
 * created. The part that paid down debt settles receivables (Dr bank / Cr
 * 1200); the rest is wallet credit the business owes back in fuel (Dr bank /
 * Cr 2100). Idempotent per payment reference.
 */
export async function syncClientPayment(tenantId: string, reference: string) {
  const rows = await prisma.clientWalletLedger.findMany({
    where: { tenantId, reference, type: { in: ["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT"] } },
    select: { clientId: true, type: true, amount: true, createdAt: true },
  });
  if (!rows.length) return [];
  const clientId = rows[0].clientId;
  const policy = await getTenantPolicy(tenantId);
  const businessDate = businessDateOf(rows[0].createdAt, policy.timezone);
  const deposit = sumMoney(rows.filter((r) => r.type === "DEPOSIT").map((r) => String(r.amount)));
  const debt = sumMoney(rows.filter((r) => r.type !== "DEPOSIT").map((r) => String(r.amount)));
  const posted = [];
  if (debt.gt(0)) {
    posted.push(await postEvent(invoicePayment({ amount: moneyString(debt), clientId }), { tenantId, businessDate, idempotencyKey: `client-payment:${reference}:receivable`, sourceId: reference }));
  }
  if (deposit.gt(0)) {
    posted.push(await postEvent(prepaidTopUp({ amount: moneyString(deposit), clientId }), { tenantId, businessDate, idempotencyKey: `client-payment:${reference}:wallet`, sourceId: reference }));
  }
  return posted;
}

/** FIN-002: wallet credit moved onto invoices (one CREDIT_APPLIED row per reference). Idempotent. */
export async function syncClientCredit(tenantId: string, reference: string) {
  const row = await prisma.clientWalletLedger.findFirst({
    where: { tenantId, reference, type: "CREDIT_APPLIED" },
    select: { clientId: true, amount: true, createdAt: true },
  });
  if (!row) return null;
  const policy = await getTenantPolicy(tenantId);
  return postEvent(clientCreditApplied({ amount: String(row.amount), clientId: row.clientId }), {
    tenantId, businessDate: businessDateOf(row.createdAt, policy.timezone), idempotencyKey: `client-credit:${reference}`, sourceId: reference,
  });
}

export async function postClientCreditQuietly(tenantId: string, reference: string) {
  try {
    await syncClientCredit(tenantId, reference);
  } catch (err) {
    logger.error({ err, reference }, "ledger_client_credit_post_failed");
  }
}

/** After the payment commits: post, but never fail the webhook over it (\`npm run ledger:sync\` catches up). */
export async function postClientPaymentQuietly(tenantId: string, reference: string) {
  try {
    await syncClientPayment(tenantId, reference);
  } catch (err) {
    logger.error({ err, reference }, "ledger_client_payment_post_failed");
  }
}
