import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { businessDayWindow, parseBusinessDate } from "@/lib/shared/time";

/**
 * COM-004 (`11` §4.5): the client's account statement, paginated, plus the
 * invoice and payment views the portal v2 sections read. Every query takes
 * the tenant and client from the signed-in actor, never from the request.
 */

export const STATEMENT_PAGE_SIZE = 25;

export const LEDGER_LABEL: Record<string, string> = {
  DEPOSIT: "Payment in",
  FUEL_DISPENSE: "Fuel",
  INVOICE_PAYMENT: "Invoice payment",
  DEBT_SETTLEMENT: "Debt payment",
  REFUND: "Refund",
  MANUAL_ADJUSTMENT: "Adjustment",
  CREDIT_APPLIED: "Credit applied to invoices",
};

/** Lines that put money on the account (the rest take it off, or move debt). */
const MONEY_IN = new Set(["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT", "REFUND"]);

export type StatementRange = { from?: string | null; to?: string | null };

function rangeWhere(range: StatementRange, timeZone: string) {
  const from = range.from ? parseBusinessDate(range.from) : null;
  const to = range.to ? parseBusinessDate(range.to) : null;
  if ((range.from && !from) || (range.to && !to)) throw new DomainError(400, "validation_error", "Use YYYY-MM-DD dates.");
  if (!from && !to) return {};
  return {
    createdAt: {
      ...(from ? { gte: businessDayWindow(from, timeZone).start } : {}),
      ...(to ? { lt: businessDayWindow(to, timeZone).end } : {}),
    },
  };
}

export type StatementLine = { id: string; at: string; type: string; label: string; description: string | null; reference: string | null; amount: number; direction: "in" | "out"; balanceAfter: number };

function line(l: { id: string; createdAt: Date; type: string; description: string | null; reference: string | null; amount: unknown; balanceAfter: unknown }): StatementLine {
  return {
    id: l.id,
    at: l.createdAt.toISOString(),
    type: l.type,
    label: LEDGER_LABEL[l.type] ?? l.type,
    description: l.description,
    reference: l.reference,
    amount: Number(l.amount),
    direction: MONEY_IN.has(l.type) ? "in" : "out",
    balanceAfter: Number(l.balanceAfter),
  };
}

export async function clientStatement(input: { tenantId: string; clientId: string; page: number; range: StatementRange; timeZone: string }) {
  const where = { tenantId: input.tenantId, clientId: input.clientId, ...rangeWhere(input.range, input.timeZone) };
  const page = Math.max(1, Math.floor(input.page) || 1);
  const [total, rows, sums] = await Promise.all([
    prisma.clientWalletLedger.count({ where }),
    prisma.clientWalletLedger.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * STATEMENT_PAGE_SIZE, take: STATEMENT_PAGE_SIZE }),
    prisma.clientWalletLedger.groupBy({ by: ["type"], where, _sum: { amount: true } }),
  ]);
  const byType = Object.fromEntries(sums.map((s) => [s.type, Number(s._sum.amount ?? 0)]));
  const moneyIn = Object.entries(byType).filter(([t]) => MONEY_IN.has(t)).reduce((a, [, v]) => a + v, 0);
  return {
    page,
    pages: Math.max(1, Math.ceil(total / STATEMENT_PAGE_SIZE)),
    total,
    lines: rows.map(line),
    totals: { fuel: byType.FUEL_DISPENSE ?? 0, paymentsIn: moneyIn },
  };
}

/** Every line in the range, oldest first, in batches (CSV export). */
export async function* statementRows(input: { tenantId: string; clientId: string; range: StatementRange; timeZone: string }) {
  const where = { tenantId: input.tenantId, clientId: input.clientId, ...rangeWhere(input.range, input.timeZone) };
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.clientWalletLedger.findMany({ where, orderBy: { id: "asc" }, take: 500, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
    if (!batch.length) return;
    for (const l of batch) {
      const v = line(l);
      yield [v.at, v.label, v.description ?? "", v.reference ?? "", v.direction === "in" ? v.amount : -v.amount, v.balanceAfter] as const;
    }
    cursor = batch[batch.length - 1].id;
  }
}

const VISIBLE_INVOICE = ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID", "WRITTEN_OFF"] as const;

/** One issued invoice with its lines and the payments put against it. Drafts and cancelled ones stay hidden. */
export async function clientInvoiceDetail(tenantId: string, clientId: string, invoiceId: string) {
  const inv = await prisma.clientInvoice.findFirst({
    where: { id: invoiceId, tenantId, clientId, status: { in: [...VISIBLE_INVOICE] } },
    include: {
      lines: { orderBy: { dispensedAt: "asc" } },
      allocations: { orderBy: { createdAt: "asc" } },
      // R2-1: credit notes on the invoice (write-offs are the station's business).
      adjustments: { where: { kind: "CREDIT_NOTE" }, orderBy: { createdAt: "asc" }, select: { id: true, number: true, amount: true, vatAmount: true, reason: true, createdAt: true } },
    },
  });
  if (!inv) return null;
  const credited = Number(inv.creditedAmount);
  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    status: inv.status,
    periodStart: inv.periodStart.toISOString(),
    periodEnd: inv.periodEnd.toISOString(),
    issuedAt: inv.issuedAt?.toISOString() ?? null,
    dueAt: inv.dueAt?.toISOString() ?? null,
    subtotal: Number(inv.subtotal),
    vatAmount: Number(inv.vatAmount),
    totalAmount: Number(inv.totalAmount),
    amountPaid: Number(inv.amountPaid),
    /** R2-1: amountPaid counts payments and credit notes; these show them apart. */
    paid: Math.round((Number(inv.amountPaid) - credited) * 100) / 100,
    credited,
    owed: inv.status === "WRITTEN_OFF" ? 0 : Math.max(0, Number(inv.totalAmount) - Number(inv.amountPaid)),
    creditNotes: inv.adjustments.map((a) => ({ id: a.id, number: a.number ?? "Credit note", amount: Number(a.amount), vatAmount: Number(a.vatAmount), reason: a.reason, at: a.createdAt.toISOString() })),
    lines: inv.lines.map((l) => ({ id: l.id, dispensedAt: l.dispensedAt.toISOString(), description: l.description, productType: l.productType, liters: Number(l.liters), pricePerLiter: Number(l.pricePerLiter), amount: Number(l.amount), vatAmount: Number(l.vatAmount) })),
    payments: inv.allocations.map((a) => ({ id: a.id, reference: a.reference, amount: Number(a.amount), at: a.createdAt.toISOString() })),
  };
}

export async function clientInvoiceList(tenantId: string, clientId: string) {
  const rows = await prisma.clientInvoice.findMany({
    where: { tenantId, clientId, status: { in: [...VISIBLE_INVOICE] } },
    select: { id: true, invoiceNumber: true, issuedAt: true, dueAt: true, periodStart: true, periodEnd: true, totalAmount: true, amountPaid: true, creditedAmount: true, status: true },
    orderBy: { issuedAt: "desc" },
    take: 200,
  });
  // R2-1: `credited` (credit notes) is shown apart from `paid` (payments); amountPaid is both.
  return rows.map((i) => ({ ...i, totalAmount: Number(i.totalAmount), amountPaid: Number(i.amountPaid), creditedAmount: Number(i.creditedAmount), paid: Math.round((Number(i.amountPaid) - Number(i.creditedAmount)) * 100) / 100, owed: i.status === "WRITTEN_OFF" ? 0 : Math.max(0, Number(i.totalAmount) - Number(i.amountPaid)) }));
}

/**
 * R2-1 (FIN-002): the credit notes raised on the client's visible invoices in
 * the statement range (newest first), each with its PDF.
 */
export async function clientCreditNotes(input: { tenantId: string; clientId: string; range: StatementRange; timeZone: string }) {
  const rows = await prisma.clientInvoiceAdjustment.findMany({
    where: { tenantId: input.tenantId, clientId: input.clientId, kind: "CREDIT_NOTE", invoice: { status: { in: [...VISIBLE_INVOICE] } }, ...rangeWhere(input.range, input.timeZone) },
    select: { id: true, number: true, amount: true, vatAmount: true, reason: true, createdAt: true, invoice: { select: { id: true, invoiceNumber: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows.map((a) => ({ id: a.id, number: a.number ?? "Credit note", amount: Number(a.amount), vatAmount: Number(a.vatAmount), reason: a.reason, at: a.createdAt.toISOString(), invoiceId: a.invoice.id, invoiceNumber: a.invoice.invoiceNumber }));
}

export type TaxLine = { id: string; date: string; kind: "VAT" | "WHT"; label: string; reference: string | null; base: number; tax: number };

const TAX_LABEL: Record<string, string> = {
  "VAT:ClientInvoice": "VAT on invoice",
  "VAT:ClientInvoiceAdjustment": "VAT credited",
  "WHT:ClientPayment": "WHT you withheld",
};

/**
 * FIN-011 (R2-1 follow-up): the tax lines of the account in the statement
 * range by tax date: VAT charged on issued invoices, VAT taken off by credit
 * notes (negative) and WHT the client withheld from payments. Cancelled
 * sources are left out, as on the tax report.
 */
export async function clientTaxLines(input: { tenantId: string; clientId: string; range: StatementRange }) {
  const from = input.range.from ? parseBusinessDate(input.range.from) : null;
  const to = input.range.to ? parseBusinessDate(input.range.to) : null;
  if ((input.range.from && !from) || (input.range.to && !to)) throw new DomainError(400, "validation_error", "Use YYYY-MM-DD dates.");
  const rows = await prisma.taxEntry.findMany({
    where: {
      tenantId: input.tenantId, partyType: "Client", partyId: input.clientId, voidedAt: null,
      ...(from || to ? { businessDate: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lte: new Date(`${to}T00:00:00Z`) } : {}) } } : {}),
    },
    select: { id: true, kind: true, sourceType: true, sourceLabel: true, baseAmount: true, taxAmount: true, businessDate: true },
    orderBy: [{ businessDate: "desc" }, { createdAt: "desc" }],
    take: 200,
  });
  const lines: TaxLine[] = rows.map((r) => ({
    id: r.id,
    date: r.businessDate.toISOString().slice(0, 10),
    kind: r.kind as TaxLine["kind"],
    label: TAX_LABEL[`${r.kind}:${r.sourceType}`] ?? r.kind,
    reference: r.sourceLabel,
    base: Number(r.baseAmount),
    tax: Number(r.taxAmount),
  }));
  const sum = (k: TaxLine["kind"]) => Math.round(lines.filter((l) => l.kind === k).reduce((a, l) => a + l.tax, 0) * 100) / 100;
  return { lines, totals: { vat: sum("VAT"), wht: sum("WHT") } };
}

const PAYMENT_TYPES = ["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT", "CREDIT_APPLIED"] as const;

/**
 * D-06: the portal takes no payments. The client pays the station by
 * transfer or at the counter; this shows what was recorded and where to pay.
 */
export const PAYMENTS_PAGE_SIZE = 50;
export async function clientPayments(tenantId: string, clientId: string, page = 1) {
  const where = { tenantId, clientId, type: { in: [...PAYMENT_TYPES] } };
  const p = Math.max(1, Math.floor(page) || 1);
  const [total, lines, accounts] = await Promise.all([
    prisma.clientWalletLedger.count({ where }),
    // COM-004: paged (newest first) instead of the latest 100 only.
    prisma.clientWalletLedger.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (p - 1) * PAYMENTS_PAGE_SIZE, take: PAYMENTS_PAGE_SIZE }),
    // Transfer accounts of the stations this client may fuel at, only those the business chose to show (Q10).
    prisma.stationBankAccount.findMany({
      where: { tenantId, isActive: true, station: { clientAccesses: { some: { clientId } } }, bankAccount: { isActive: true, showToClients: true } },
      select: { station: { select: { name: true } }, bankAccount: { select: { id: true, accountName: true, accountNumber: true, bankName: true } } },
    }),
  ]);
  const byAccount = new Map<string, { accountName: string; accountNumber: string; bankName: string; stations: string[] }>();
  for (const a of accounts) {
    const row = byAccount.get(a.bankAccount.id) ?? { accountName: a.bankAccount.accountName, accountNumber: a.bankAccount.accountNumber, bankName: a.bankAccount.bankName, stations: [] };
    row.stations.push(a.station.name);
    byAccount.set(a.bankAccount.id, row);
  }
  return { payments: lines.map(line), payTo: [...byAccount.values()], page: p, pages: Math.max(1, Math.ceil(total / PAYMENTS_PAGE_SIZE)), total };
}
