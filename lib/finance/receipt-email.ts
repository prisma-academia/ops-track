import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { formatDate, formatMoney } from "@/lib/format";

/**
 * FIN-002: the payment receipt by e-mail. Sent after staff record a payment
 * (unless they untick it) and from "E-mail receipt" on the receipt page.
 * It says what was received, where it went (invoices, the balance owed,
 * wallet credit) and what the client owes now. Worker-safe (no next/*).
 *
 * Built from the wallet ledger rows of the payment reference, so the e-mail
 * says the same as the printed receipt.
 */
const PAYMENT_TYPES = ["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT"] as const;

const r2 = (n: number) => Math.round(n * 100) / 100;

export type ReceiptFacts = {
  reference: string;
  receivedAt: Date;
  toInvoices: { invoiceNumber: string; amount: number; stillOwed: number }[];
  toBalance: number;
  toWallet: number;
  total: number;
  outstandingDebt: number;
  depositBalance: number;
};

/** The e-mail's text, one paragraph per line. Pure. */
export function receiptLines(f: ReceiptFacts, businessName: string): string[] {
  const lines = [`${businessName} received ${formatMoney(f.total)} from you on ${formatDate(f.receivedAt)} (reference ${f.reference}). Thank you.`];
  for (const i of f.toInvoices) {
    lines.push(`${formatMoney(i.amount)} paid towards invoice ${i.invoiceNumber}${i.stillOwed > 0 ? `, ${formatMoney(i.stillOwed)} still owed on it` : ", now paid in full"}.`);
  }
  const unallocated = r2(f.toBalance - f.toInvoices.reduce((s, i) => s + i.amount, 0));
  if (unallocated > 0) lines.push(`${formatMoney(unallocated)} paid towards your balance.`);
  if (f.toWallet > 0) lines.push(`${formatMoney(f.toWallet)} added to your wallet credit.`);
  lines.push(
    f.outstandingDebt > 0
      ? `You now owe ${formatMoney(f.outstandingDebt)}.${f.depositBalance > 0 ? ` Your wallet credit is ${formatMoney(f.depositBalance)}.` : ""}`
      : f.depositBalance > 0 ? `Nothing is owed. Your wallet credit is ${formatMoney(f.depositBalance)}.` : "Nothing is owed on your account.",
  );
  lines.push("Keep this e-mail as your receipt. Contact us if anything here looks wrong.");
  return lines;
}

/** Send the receipt for one payment reference. Throws when there is nothing to send or nowhere to send it. */
export async function sendPaymentReceipt(tenantId: string, reference: string) {
  const rows = await prisma.clientWalletLedger.findMany({
    where: { tenantId, reference, type: { in: [...PAYMENT_TYPES] } },
    select: { clientId: true, type: true, amount: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (!rows.length) throw new DomainError(404, "not_found", "No payment with that reference.");
  const clientId = rows[0].clientId;
  const [client, tenant, allocations] = await Promise.all([
    prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { email: true, companyName: true, firstName: true, lastName: true, outstandingDebt: true, depositBalance: true } }),
    prisma.tenant.findFirst({ where: { id: tenantId }, select: { name: true } }),
    prisma.clientInvoicePayment.findMany({
      where: { tenantId, reference },
      select: { amount: true, invoice: { select: { invoiceNumber: true, totalAmount: true, amountPaid: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  if (!client) throw new DomainError(404, "not_found", "Client not found.");
  if (!client.email) throw new DomainError(409, "no_email", "This client has no e-mail address.");
  const sum = (t: string[]) => r2(rows.filter((r) => t.includes(r.type)).reduce((s, r) => s + Number(r.amount), 0));
  const facts: ReceiptFacts = {
    reference,
    receivedAt: rows[0].createdAt,
    toInvoices: allocations.map((a) => ({ invoiceNumber: a.invoice.invoiceNumber, amount: r2(Number(a.amount)), stillOwed: Math.max(0, r2(Number(a.invoice.totalAmount) - Number(a.invoice.amountPaid))) })),
    toBalance: sum(["INVOICE_PAYMENT", "DEBT_SETTLEMENT"]),
    toWallet: sum(["DEPOSIT"]),
    total: sum([...PAYMENT_TYPES]),
    outstandingDebt: r2(Number(client.outstandingDebt)),
    depositBalance: r2(Number(client.depositBalance)),
  };
  const businessName = tenant?.name ?? "We";
  const title = `Payment received: ${formatMoney(facts.total)}`;
  await sendEmail({
    to: client.email,
    subject: `${tenant?.name ?? "Your fuel account"}: ${title}`,
    html: notificationEmail({
      name: client.companyName || [client.firstName, client.lastName].filter(Boolean).join(" ") || null,
      title,
      body: receiptLines(facts, businessName).join("\n"),
      moduleLabel: "Billing",
    }),
  });
  return { reference, sentTo: client.email, total: facts.total };
}

/** After a payment is recorded: e-mail the receipt when the client has an address; never fail the payment over it. */
export async function sendPaymentReceiptQuietly(tenantId: string, reference: string) {
  try {
    return await sendPaymentReceipt(tenantId, reference);
  } catch (err) {
    if (!(err instanceof DomainError && err.code === "no_email")) logger.error({ err, reference }, "payment_receipt_email_failed");
    return null;
  }
}
