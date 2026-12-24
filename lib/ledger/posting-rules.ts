import { DomainError } from "@/lib/api/domain-error";
import { moneyString, roundMoney, sumMoney, toDecimal, type DecimalInput, type Money } from "@/lib/shared/money";
import type { LineDimensions } from "./journal-rules";

/**
 * DM-003: posting rules (`09` §4.3). Each business event maps to journal
 * lines by account code, as pure functions: no database, no clock. Every rule
 * returns a balanced set of lines for any valid input (property-tested), and
 * drops zero lines. `postEvent` (events.ts) resolves the codes and posts.
 *
 * Dimensions (station, trip, order, party, product, litres) go on the lines
 * rather than into per-station sub-accounts, so reports can slice by them
 * without the chart growing with every station.
 */

export type RuleLine = LineDimensions & { code: string; debit?: string; credit?: string };
export type RuleOutput = { sourceType: string; description: string; lines: RuleLine[] };

const amt = (v: DecimalInput | null | undefined, what: string): Money => {
  const d = roundMoney(v ?? 0);
  if (d.isNegative()) throw new DomainError(400, "validation_error", `${what} can't be negative.`);
  return d;
};
const dr = (code: string, v: Money, dims: LineDimensions = {}): RuleLine => ({ ...dims, code, debit: moneyString(v) });
const cr = (code: string, v: Money, dims: LineDimensions = {}): RuleLine => ({ ...dims, code, credit: moneyString(v) });
const nonZero = (lines: RuleLine[]) => lines.filter((l) => !toDecimal(l.debit ?? 0).isZero() || !toDecimal(l.credit ?? 0).isZero());

function out(sourceType: string, description: string, lines: RuleLine[]): RuleOutput {
  const kept = nonZero(lines);
  const d = sumMoney(kept.map((l) => l.debit ?? 0));
  const c = sumMoney(kept.map((l) => l.credit ?? 0));
  // A rule bug, not bad input: fail loudly before the database does.
  if (!d.equals(c)) throw new Error(`posting rule ${sourceType} is unbalanced: ${d.toFixed(2)} vs ${c.toFixed(2)}`);
  return { sourceType, description, lines: kept };
}

// ── Station day ─────────────────────────────────────────────────────────────

export type StationDaySalesInput = {
  stationId: string;
  /** Per product: litres sold, sales value, weighted-average cost of those litres. */
  products: { productCode: string; litres: DecimalInput; revenue: DecimalInput; cost: DecimalInput }[];
  tenders: { cash?: DecimalInput; pos?: DecimalInput; transfer?: DecimalInput; clientAccount?: DecimalInput; creditSale?: DecimalInput; prepaid?: DecimalInput; voucher?: DecimalInput };
};

/**
 * Station day approved. Dr tenders (cash 1000, POS 1150, transfers 1100,
 * client account and credit sales 1200, prepaid wallets and vouchers 2100),
 * Cr retail sales 4000 per product. Tenders short of sales → Dr staff
 * receivable 1210; over → Cr cash over 4910. Then COGS: Dr 5000, Cr 1300.
 */
export function stationDaySales(i: StationDaySalesInput): RuleOutput {
  const s = { stationId: i.stationId };
  const t = i.tenders;
  const tenderLines = [
    dr("1000", amt(t.cash, "Cash"), s),
    dr("1150", amt(t.pos, "POS"), s),
    dr("1100", amt(t.transfer, "Transfers"), s),
    dr("1200", amt(t.clientAccount, "Client account").plus(amt(t.creditSale, "Credit sales")), s),
    dr("2100", amt(t.prepaid, "Prepaid").plus(amt(t.voucher, "Vouchers")), s),
  ];
  const tendered = sumMoney(tenderLines.map((l) => l.debit));
  const revenue = sumMoney(i.products.map((p) => amt(p.revenue, "Sales")));
  const diff = tendered.minus(revenue);
  const lines: RuleLine[] = [
    ...tenderLines,
    ...i.products.map((p) => cr("4000", amt(p.revenue, "Sales"), { ...s, productCode: p.productCode, litres: p.litres })),
    diff.isNegative() ? dr("1210", diff.negated(), { ...s, memo: "Cash shortage" }) : cr("4910", diff, { ...s, memo: "Cash over" }),
  ];
  for (const p of i.products) {
    const cost = amt(p.cost, "Cost");
    lines.push(dr("5000", cost, { ...s, productCode: p.productCode, litres: p.litres }), cr("1300", cost, { ...s, productCode: p.productCode, litres: p.litres }));
  }
  return out("StationDay", "Station day sales", lines);
}

/** Tank variance written off at cost: loss Dr 5200 / Cr 1300; gain Dr 1300 / Cr 4900. */
export function tankVariance(i: { stationId: string; productCode: string; litres: DecimalInput; value: DecimalInput; direction: "loss" | "gain" }): RuleOutput {
  const v = amt(i.value, "Variance value");
  const dims = { stationId: i.stationId, productCode: i.productCode, litres: i.litres };
  return i.direction === "loss"
    ? out("TankVariance", "Tank variance written off", [dr("5200", v, dims), cr("1300", v, dims)])
    : out("TankVariance", "Tank stock gain", [dr("1300", v, dims), cr("4900", v, dims)]);
}

/**
 * EXC-001: a dip-vs-meter variance resolved as a real loss or gain. Station
 * sales (and so cost of fuel sold) follow the dips, and the stock book is set
 * by the dips, so inventory already matches the tank. What the resolution
 * changes is the label on the cost: a loss moves the cost of the missing
 * litres from cost of fuel sold to product losses (Dr 5200 / Cr 5000); a gain
 * books the litres the meters pumped beyond the dips at cost against stock
 * gains (Dr 5000 / Cr 4900). Net profit is unchanged either way; margin and
 * the losses line become true.
 */
export function varianceReclass(i: { stationId: string; productCode: string; litres: DecimalInput; value: DecimalInput; direction: "loss" | "gain" }): RuleOutput {
  const v = amt(i.value, "Variance value");
  const dims = { stationId: i.stationId, productCode: i.productCode, litres: i.litres };
  return i.direction === "loss"
    ? out("Exception", "Tank variance written off as a loss", [dr("5200", v, { ...dims, memo: "Dip-vs-meter loss" }), cr("5000", v, dims)])
    : out("Exception", "Tank variance booked as a gain", [dr("5000", v, dims), cr("4900", v, { ...dims, memo: "Dip-vs-meter gain" })]);
}

/**
 * EXC-001 / D-61: a station day's cash shortage sits in staff receivables
 * (1210) from the day's journal. Written off: Dr operating expenses 6000 /
 * Cr 1210. Found (the cash turned up): Dr cash on hand 1000 / Cr 1210.
 */
export function cashShortageSettled(i: { stationId: string; amount: DecimalInput; how: "write_off" | "found" }): RuleOutput {
  const v = amt(i.amount, "Shortage");
  const s = { stationId: i.stationId };
  return i.how === "write_off"
    ? out("Exception", "Cash shortage written off", [dr("6000", v, { ...s, memo: "Cash shortage written off" }), cr("1210", v, s)])
    : out("Exception", "Cash shortage found", [dr("1000", v, { ...s, memo: "Cash shortage found" }), cr("1210", v, s)]);
}

// ── Cash custody ────────────────────────────────────────────────────────────

/** Lodgement made: Dr cash in transit 1010 / Cr cash on hand 1000. */
export const lodgementMade = (i: { stationId: string; amount: DecimalInput }): RuleOutput =>
  out("CashMovement", "Lodgement to bank", [dr("1010", amt(i.amount, "Amount"), { stationId: i.stationId }), cr("1000", amt(i.amount, "Amount"), { stationId: i.stationId })]);

/** Lodgement confirmed by the bank: Dr bank 1100 / Cr cash in transit 1010. */
export const lodgementCleared = (i: { stationId: string; amount: DecimalInput }): RuleOutput =>
  out("CashMovement", "Lodgement cleared", [dr("1100", amt(i.amount, "Amount"), { stationId: i.stationId }), cr("1010", amt(i.amount, "Amount"), { stationId: i.stationId })]);

/**
 * FIN-007/FIN-008: POS takings settled by the acquirer. The station day put
 * the takings in POS settlement receivable 1150; the bank credit clears it,
 * and what the acquirer kept is a card charge: Dr bank 1100 (received) +
 * Dr bank and card charges 6010 (expected − received) / Cr 1150 (expected).
 * A credit above the takings reduces the charges (Cr 6010).
 */
export function posSettled(i: { stationId: string; expected: DecimalInput; received: DecimalInput; memo?: string | null }): RuleOutput {
  const expected = amt(i.expected, "POS takings");
  const received = amt(i.received, "Amount received");
  const fee = expected.minus(received);
  const s = { stationId: i.stationId, memo: i.memo ?? null };
  return out("PosSettlement", "POS takings settled", [
    dr("1100", received, s),
    fee.isNegative() ? cr("6010", fee.negated(), { ...s, memo: "POS settled above takings" }) : dr("6010", fee, { ...s, memo: "POS card charges" }),
    cr("1150", expected, s),
  ]);
}

// ── Expenses ────────────────────────────────────────────────────────────────

/** Expense paid: Dr operating expenses 6000 (or owner drawings 3100 when personal) / Cr cash 1000 or bank 1100. */
export function expensePaid(i: { amount: DecimalInput; paidFrom: "cash" | "bank"; personal?: boolean; stationId?: string | null; memo?: string }): RuleOutput {
  const v = amt(i.amount, "Amount");
  const dims = { stationId: i.stationId ?? null, memo: i.memo ?? null };
  return out("Expense", i.personal ? "Owner drawing" : "Expense paid", [dr(i.personal ? "3100" : "6000", v, dims), cr(i.paidFrom === "cash" ? "1000" : "1100", v, dims)]);
}

/**
 * FIN-004 (L11): money the owner takes out is not an expense. It has its own
 * journal type (`OwnerDrawing`): Dr owner drawings 3100 / Cr cash 1000 or bank 1100.
 */
export function ownerDrawing(i: { amount: DecimalInput; paidFrom: "cash" | "bank"; stationId?: string | null; memo?: string | null }): RuleOutput {
  const v = amt(i.amount, "Amount");
  const dims = { stationId: i.stationId ?? null, memo: i.memo ?? null };
  return out("OwnerDrawing", "Owner drawing", [dr("3100", v, dims), cr(i.paidFrom === "cash" ? "1000" : "1100", v, dims)]);
}

// ── Fleet and supply ────────────────────────────────────────────────────────

/** Supplier paid in advance: Dr supplier prepayments 1400 / Cr bank 1100 (cash on hand 1000 when paid in cash). */
export const supplierPrepayment = (i: { amount: DecimalInput; supplierId: string; orderId?: string | null; paidFrom?: "cash" | "bank"; memo?: string | null }): RuleOutput =>
  out("SupplierPayment", "Supplier prepayment", [
    dr("1400", amt(i.amount, "Amount"), { partyType: "Supplier", partyId: i.supplierId, orderId: i.orderId ?? null, memo: i.memo ?? null }),
    cr(i.paidFrom === "cash" ? "1000" : "1100", amt(i.amount, "Amount"), { orderId: i.orderId ?? null, memo: i.memo ?? null }),
  ]);

/** Product lifted at depot (trip loaded): Dr in transit 1310 / Cr prepayment 1400 (or payable 2000 when bought on credit). */
export function productLifted(i: { landedCost: DecimalInput; litres: DecimalInput; supplierId: string | null; tripId: string; orderId?: string; productCode: string; prepaid: boolean }): RuleOutput {
  const v = amt(i.landedCost, "Landed cost");
  const dims = { tripId: i.tripId, orderId: i.orderId ?? null, productCode: i.productCode, litres: i.litres };
  return out("Trip", "Product lifted", [dr("1310", v, dims), cr(i.prepaid ? "1400" : "2000", v, { ...dims, partyType: "Supplier", partyId: i.supplierId })]);
}

/** Delivered into an own station's tank: Dr station inventory 1300 / Cr in transit 1310. */
export const stationReceipt = (i: { value: DecimalInput; litres: DecimalInput; stationId: string; tripId: string; productCode: string }): RuleOutput =>
  out("Receipt", "Station receipt", [
    dr("1300", amt(i.value, "Value"), { stationId: i.stationId, tripId: i.tripId, productCode: i.productCode, litres: i.litres }),
    cr("1310", amt(i.value, "Value"), { tripId: i.tripId, productCode: i.productCode, litres: i.litres }),
  ]);

/** Transit loss at cost, charged to the transporter (Dr 1220) or absorbed (Dr 5200) / Cr in transit 1310. */
export const transitLoss = (i: { value: DecimalInput; litres: DecimalInput; tripId: string; productCode: string; chargedTo: "transporter" | "company"; transporterId?: string }): RuleOutput =>
  out("Trip", "Transit loss", [
    dr(i.chargedTo === "transporter" ? "1220" : "5200", amt(i.value, "Value"), { tripId: i.tripId, productCode: i.productCode, litres: i.litres, ...(i.chargedTo === "transporter" ? { partyType: "Transporter", partyId: i.transporterId ?? null } : {}) }),
    cr("1310", amt(i.value, "Value"), { tripId: i.tripId, productCode: i.productCode, litres: i.litres }),
  ]);

/**
 * Trip settled (FLT-005 formula: net = gross − deductions). Dr transport cost
 * 5100 gross; Cr each deduction (shortage recoveries reduce product losses
 * 5200, everything else reduces transport cost 5100); Cr transporter payable
 * 2010 with the net, or, when deductions exceed the fee, Dr transporter
 * receivable 1220 with the shortfall.
 */
export function tripSettled(i: { tripId: string; transporterId: string; gross: DecimalInput; deductions: { cause: string; amount: DecimalInput }[] }): RuleOutput {
  const gross = amt(i.gross, "Gross fee");
  const party = { tripId: i.tripId, partyType: "Transporter", partyId: i.transporterId };
  const deds = i.deductions.map((d) => ({ cause: d.cause, v: amt(d.amount, "Deduction") }));
  const net = gross.minus(sumMoney(deds.map((d) => d.v)));
  return out("TripSettlement", "Trip settled", [
    dr("5100", gross, { tripId: i.tripId }),
    ...deds.map((d) => cr(d.cause === "shortage" ? "5200" : "5100", d.v, { tripId: i.tripId, memo: `Deduction: ${d.cause}` })),
    net.isNegative() ? dr("1220", net.negated(), party) : cr("2010", net, party),
  ]);
}

/** Transporter paid: Dr transporter payable 2010 / Cr bank 1100 (cash on hand 1000 when paid in cash). */
export const transporterPaid = (i: { amount: DecimalInput; transporterId: string; tripId?: string | null; paidFrom?: "cash" | "bank"; memo?: string | null }): RuleOutput =>
  out("TransportPayment", "Transporter paid", [
    dr("2010", amt(i.amount, "Amount"), { partyType: "Transporter", partyId: i.transporterId, tripId: i.tripId ?? null, memo: i.memo ?? null }),
    cr(i.paidFrom === "cash" ? "1000" : "1100", amt(i.amount, "Amount"), { tripId: i.tripId ?? null, memo: i.memo ?? null }),
  ]);

// ── Clients ─────────────────────────────────────────────────────────────────

/**
 * DM-003: a client fill at a station (COM-002). The station day already
 * books the sale: its client-account tender is Dr 1200 at the station with no
 * party, against retail sales 4000. This moves that receivable onto the
 * client: Dr receivables 1200 for the client (postpaid, on account) or
 * Dr customer deposits 2100 for the client (prepaid wallet) / Cr 1200 at the
 * station. So no revenue is booked twice, and what is left on 1200 without a
 * party at a station is client-account tender no fill explains.
 */
export const clientFill = (i: { amount: DecimalInput; clientId: string; stationId: string; productCode: string; litres: DecimalInput; prepaid: boolean; memo?: string | null }): RuleOutput =>
  out("ClientFill", i.prepaid ? "Prepaid client fill" : "Client fill on account", [
    dr(i.prepaid ? "2100" : "1200", amt(i.amount, "Amount"), { partyType: "Client", partyId: i.clientId, stationId: i.stationId, productCode: i.productCode, litres: i.litres, memo: i.memo ?? null }),
    cr("1200", amt(i.amount, "Amount"), { stationId: i.stationId, productCode: i.productCode, litres: i.litres, memo: i.memo ?? null }),
  ]);

/** Prepaid client top-up: Dr bank 1100 / Cr customer deposits 2100. */
export const prepaidTopUp = (i: { amount: DecimalInput; clientId: string }): RuleOutput =>
  out("ClientTopUp", "Client wallet top-up", [dr("1100", amt(i.amount, "Amount")), cr("2100", amt(i.amount, "Amount"), { partyType: "Client", partyId: i.clientId })]);

/** Client pays an invoice: Dr bank 1100 / Cr receivables 1200. */
export const invoicePayment = (i: { amount: DecimalInput; clientId: string }): RuleOutput =>
  out("InvoicePayment", "Invoice payment", [dr("1100", amt(i.amount, "Amount")), cr("1200", amt(i.amount, "Amount"), { partyType: "Client", partyId: i.clientId })]);

/** FIN-002: wallet credit applied to a client's invoices: Dr customer deposits 2100 / Cr receivables 1200. No cash moves. */
export const clientCreditApplied = (i: { amount: DecimalInput; clientId: string }): RuleOutput =>
  out("ClientCreditApplied", "Wallet credit applied to invoices", [dr("2100", amt(i.amount, "Amount"), { partyType: "Client", partyId: i.clientId }), cr("1200", amt(i.amount, "Amount"), { partyType: "Client", partyId: i.clientId })]);

/**
 * Q1/Q2 (FIN-001/FIN-002): part or all of a client invoice is no longer
 * owed. Cr receivables 1200 by the gross. The net share is Dr retail sales
 * 4000 (a credit note gives back revenue) or Dr bad debts 6100 (a write-off).
 * The VAT share is Dr VAT output 2200 when VAT is reversed (always for a
 * credit note, R2-1; for a write-off when the tenant policy says so), else Dr
 * 6100 (the VAT stays owed to NRS and the business absorbs it).
 */
export function invoiceAdjusted(i: { kind: "CREDIT_NOTE" | "WRITE_OFF"; amount: DecimalInput; vatAmount: DecimalInput; vatReversed: boolean; clientId: string; memo?: string | null }): RuleOutput {
  const gross = amt(i.amount, "Amount");
  const vat = amt(i.vatAmount, "VAT");
  if (vat.gt(gross)) throw new DomainError(400, "validation_error", "VAT can't be more than the amount.");
  const party = { partyType: "Client", partyId: i.clientId, memo: i.memo ?? null };
  const credit = i.kind === "CREDIT_NOTE";
  return out(credit ? "ClientCreditNote" : "ClientInvoiceWriteOff", credit ? "Credit note on client invoice" : "Client invoice written off", [
    dr(credit ? "4000" : "6100", gross.minus(vat), party),
    dr(i.vatReversed ? "2200" : "6100", vat, party),
    cr("1200", gross, party),
  ]);
}

// ── Tax (FIN-011) ───────────────────────────────────────────────────────────

/** VAT charged on an issued client invoice: Dr receivables 1200 / Cr VAT output 2200. */
export const invoiceVat = (i: { amount: DecimalInput; clientId: string; memo?: string | null }): RuleOutput =>
  out("ClientInvoice", "VAT on client invoice", [
    dr("1200", amt(i.amount, "VAT"), { partyType: "Client", partyId: i.clientId, memo: i.memo ?? null }),
    cr("2200", amt(i.amount, "VAT"), { partyType: "Client", partyId: i.clientId, memo: i.memo ?? null }),
  ]);

/**
 * WHT a client withheld when paying: the gross settled the receivable (the
 * payment journal) but only the net reached the bank, so the withheld part
 * moves from bank to WHT credits: Dr 1230 / Cr bank 1100.
 */
export const clientWhtWithheld = (i: { amount: DecimalInput; clientId: string; memo?: string | null }): RuleOutput =>
  out("ClientPayment", "WHT withheld by client", [
    dr("1230", amt(i.amount, "WHT"), { partyType: "Client", partyId: i.clientId, memo: i.memo ?? null }),
    cr("1100", amt(i.amount, "WHT"), { memo: i.memo ?? null }),
  ]);

/**
 * WHT withheld from a supplier payment: the supplier's account is settled by
 * the gross (the withheld part goes to NRS on their behalf): Dr supplier
 * prepayments 1400 / Cr WHT payable 2210. The cash part is the payment itself.
 */
export const supplierWhtWithheld = (i: { amount: DecimalInput; supplierId: string; orderId?: string | null; memo?: string | null }): RuleOutput =>
  out("SupplierPayment", "WHT withheld from supplier", [
    dr("1400", amt(i.amount, "WHT"), { partyType: "Supplier", partyId: i.supplierId, orderId: i.orderId ?? null, memo: i.memo ?? null }),
    cr("2210", amt(i.amount, "WHT"), { partyType: "Supplier", partyId: i.supplierId, orderId: i.orderId ?? null, memo: i.memo ?? null }),
  ]);

/**
 * FIN-011: VAT or WHT paid over to NRS: Dr VAT output 2200 (WHT payable
 * 2210) / Cr bank 1100 (cash on hand 1000 when paid in cash).
 */
export const taxRemitted = (i: { kind: "VAT" | "WHT"; amount: DecimalInput; paidFrom: "cash" | "bank"; memo?: string | null }): RuleOutput =>
  out("TaxRemittance", i.kind === "VAT" ? "VAT paid to NRS" : "WHT paid to NRS", [
    dr(i.kind === "VAT" ? "2200" : "2210", amt(i.amount, "Amount"), { memo: i.memo ?? null }),
    cr(i.paidFrom === "cash" ? "1000" : "1100", amt(i.amount, "Amount"), { memo: i.memo ?? null }),
  ]);

// ── Bank statement lines (FIN-007) ──────────────────────────────────────────

/** What an "explained" bank line was, when it needs a journal. OTHER posts nothing. */
export const BANK_LINE_CATEGORIES = ["BANK_CHARGE", "INTEREST", "OWNER", "OTHER"] as const;
export type BankLineCategory = (typeof BANK_LINE_CATEGORIES)[number];

/**
 * FIN-007: a statement line explained as something the books don't hold
 * yet. `amount` is signed as on the statement (money in positive):
 *
 *   BANK_CHARGE  out: Dr bank and card charges 6010 / Cr bank 1100   (in: a refund, the other way)
 *   INTEREST     in:  Dr bank 1100 / Cr interest income 4920         (out: Dr interest and finance costs 6020 / Cr 1100)
 *   OWNER        in:  Dr bank 1100 / Cr owner's equity 3000          (out: Dr owner drawings 3100 / Cr 1100)
 */
export function bankLineExplained(i: { category: Exclude<BankLineCategory, "OTHER">; amount: DecimalInput; memo?: string | null }): RuleOutput {
  const signed = roundMoney(i.amount);
  const v = signed.abs();
  const moneyIn = signed.isPositive();
  const d = { memo: i.memo ?? null };
  const other = i.category === "BANK_CHARGE" ? "6010" : i.category === "INTEREST" ? (moneyIn ? "4920" : "6020") : (moneyIn ? "3000" : "3100");
  const what = i.category === "BANK_CHARGE" ? (moneyIn ? "Bank charges refunded" : "Bank charges") : i.category === "INTEREST" ? (moneyIn ? "Interest received" : "Interest paid") : (moneyIn ? "Money in from the owner" : "Money out to the owner");
  return out("BankStatementLine", what, moneyIn ? [dr("1100", v, d), cr(other, v, d)] : [dr(other, v, d), cr("1100", v, d)]);
}

// ── Cut-over (DM-009) ───────────────────────────────────────────────────────

export type OpeningLine = LineDimensions & { code: string; side: "debit" | "credit"; amount: DecimalInput };

/** Opening balances at the cut-over date; whatever doesn't balance lands in opening balance equity 3900. */
export function openingBalances(i: { lines: OpeningLine[] }): RuleOutput {
  const lines = i.lines.map(({ code, side, amount, ...dims }) => (side === "debit" ? dr : cr)(code, amt(amount, "Opening balance"), dims));
  const diff = sumMoney(lines.map((l) => l.debit ?? 0)).minus(sumMoney(lines.map((l) => l.credit ?? 0)));
  if (!diff.isZero()) lines.push(diff.isPositive() ? cr("3900", diff, { memo: "Balancing figure" }) : dr("3900", diff.negated(), { memo: "Balancing figure" }));
  return out("OpeningBalance", "Opening balances", lines);
}
