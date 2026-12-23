import { prisma } from "@/lib/db/client";

/**
 * FIN-009 (D-06): where and how a client pays. No money passes through
 * OpsTrack: the client transfers to the business's own account and quotes
 * their transfer code (or the invoice number), and bank reconciliation
 * (FIN-007) finds the payment by it. Shown on invoices, in reminders and on
 * the portal's payments page.
 *
 * Accounts: the active transfer accounts of the stations this client may
 * fuel at; when none are linked, the business's active station accounts.
 */
export type PayAccount = { bankName: string; accountName: string; accountNumber: string };
export type PayInstructions = { paymentCode: string | null; accounts: PayAccount[] };

export async function paymentInstructions(tenantId: string, clientId: string): Promise<PayInstructions> {
  const [client, linked] = await Promise.all([
    prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { paymentCode: true } }),
    prisma.stationBankAccount.findMany({
      where: { tenantId, isActive: true, station: { clientAccesses: { some: { clientId } } }, bankAccount: { isActive: true } },
      select: { bankAccount: { select: { id: true, bankName: true, accountName: true, accountNumber: true } } },
    }),
  ]);
  const seen = new Map<string, PayAccount>();
  for (const l of linked) seen.set(l.bankAccount.id, { bankName: l.bankAccount.bankName, accountName: l.bankAccount.accountName, accountNumber: l.bankAccount.accountNumber });
  if (!seen.size) {
    const any = await prisma.bankAccount.findMany({
      where: { tenantId, scope: "STATION", isActive: true },
      select: { id: true, bankName: true, accountName: true, accountNumber: true },
      orderBy: { bankName: "asc" },
      take: 3,
    });
    for (const a of any) seen.set(a.id, { bankName: a.bankName, accountName: a.accountName, accountNumber: a.accountNumber });
  }
  return { paymentCode: client?.paymentCode ?? null, accounts: [...seen.values()].slice(0, 3) };
}

/** Plain-text lines for an e-mail or a printed invoice ("quote X" + each account). */
export function payInstructionLines(p: PayInstructions, invoiceNumber?: string | null): string[] {
  const quote = [p.paymentCode, invoiceNumber].filter(Boolean) as string[];
  const lines: string[] = [];
  if (p.accounts.length) {
    lines.push(`Pay by transfer to ${p.accounts.length === 1 ? "this account" : "one of these accounts"}:`);
    for (const a of p.accounts) lines.push(`${a.bankName} · ${a.accountName} · ${a.accountNumber}`);
  }
  if (quote.length) lines.push(`Quote ${quote.join(" or ")} in the transfer narration so the payment is matched to your account.`);
  return lines;
}
