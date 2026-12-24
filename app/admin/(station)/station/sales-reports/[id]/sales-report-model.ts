// Pure data shaping for the sales report detail page (UX-008). No React and
// no "use client": the page computes these on the server and the client
// islands reuse the same helpers.
import { formatTimeOnly } from "@/lib/utils";

export interface SalesReportUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

export interface BankAccount {
  id: string;
  accountName: string;
  accountNumber: string;
  bankName: string;
}

export type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED" | "PARTIAL";

export interface PaymentReviewEvent {
  id: string;
  status: ReviewStatus;
  reason?: string | null;
  reviewedAt: string | Date;
  reviewedBy?: SalesReportUser | null;
}

export interface SalesPaymentRow {
  id: string;
  method: "POS" | "TRANSFER";
  amount: number;
  receiptUrl?: string | null;
  status: ReviewStatus;
  reason?: string | null;
  bankAccount?: BankAccount | null;
  createdAt?: string | Date;
  reviews?: PaymentReviewEvent[];
}

export interface PaymentEntry {
  id: string;
  amountPos: number;
  amountTransfer: number;
  appliedCredit?: number;
  status: ReviewStatus;
  logDate: string | Date;
  createdAt?: string | Date;
  posReceiptUrl?: string | null;
  transferReceiptUrl?: string | null;
  recordedBy?: SalesReportUser | null;
  approvedBy?: SalesReportUser | null;
  reason?: string | null;
  posBankAccount?: BankAccount | null;
  transferBankAccount?: BankAccount | null;
  payments?: SalesPaymentRow[];
  litersSold?: number;
  pricePerLiter?: number;
}

export interface SalesReportRow extends PaymentEntry {
  tenantId: string;
  stationId: string;
  productType: string;
  litersSold: number;
  pricePerLiter: number;
  isDebtRepayment?: boolean;
  parentSaleId?: string | null;
  station: { id: string; name: string; code: string };
  recordedBy: SalesReportUser | null;
  approvedBy: SalesReportUser | null;
  parentSale?: (PaymentEntry & {
    productType: string;
    litersSold: number;
    pricePerLiter: number;
    debtRepayments: PaymentEntry[];
  }) | null;
  dippingClosing?: {
    id: string;
    recordedAt: string | Date;
    closingLiters?: number;
    session?: {
      id: string;
      openingLiters: number;
      openingGapConfirmed?: boolean;
      tank?: { name: string };
    };
  } | null;
  debtRepayments?: PaymentEntry[];
}

export type PaymentLine = {
  id: string;
  sourceId: string;
  paymentId: string;
  logDate: string;
  createdAt?: string | Date;
  sourceType: "INITIAL_SALE" | "DEBT_REPAYMENT";
  method: "POS" | "TRANSFER";
  label: string;
  amount: number;
  bankName: string;
  accountName: string;
  accountNumber: string;
  receiptUrl: string | null;
  status: ReviewStatus;
  recordedBy: SalesReportUser | null;
  approvedBy: SalesReportUser | null;
  reason: string | null;
  isCurrent: boolean;
  reviews: PaymentReviewEvent[];
};

export type DippingAlert = {
  openingLiters: number;
  expectedOpening: number;
  sessionId: string;
  tankName: string;
  closingLiters: number;
  /** STN-002: for working out a cm dip through the tank's strapping chart. */
  tankId?: string;
};

export type SaleMetrics = {
  expected: number;
  pos: number;
  transfer: number;
  received: number;
  outstanding: number;
  litersSold: number;
  pricePerLiter: number;
  repayments: number;
  pendingApprovals: number;
  appliedCredit: number;
};

export const statusVariant: Record<ReviewStatus, "default" | "secondary" | "destructive" | "outline"> = {
  APPROVED: "default",
  PENDING: "secondary",
  REJECTED: "destructive",
  PARTIAL: "outline",
};

export function fmtMoney(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Litres with thousands separators, fixed locale so server and browser agree. */
export function fmtLitres(n: number) {
  return n.toLocaleString("en-NG");
}

export function userName(user?: SalesReportUser | null) {
  if (!user) return "Unknown";
  return `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email;
}

export function sourceLabel(sourceType: PaymentLine["sourceType"] | undefined) {
  return sourceType === "INITIAL_SALE" ? "Initial sale" : "Debt repayment";
}

export function receiptName(method: PaymentLine["method"]) {
  return method === "POS" ? "POS Receipt" : "Transfer Receipt";
}

export function isPdfUrl(url: string | null | undefined) {
  return Boolean(url && url.toLowerCase().includes(".pdf"));
}

/** Lines created before per-payment reviews carry the sale id as payment id. */
export function isLegacyLine(line: Pick<PaymentLine, "paymentId" | "sourceId">) {
  return line.paymentId === line.sourceId;
}

export function approvedReceived(entry: PaymentEntry) {
  if (entry.payments && entry.payments.length > 0) {
    return entry.payments
      .filter((p) => p.status === "APPROVED")
      .reduce((sum, p) => sum + Number(p.amount), 0);
  }
  return Number(entry.amountPos) + Number(entry.amountTransfer);
}

function legacyLine(
  entry: PaymentEntry,
  sourceType: PaymentLine["sourceType"],
  currentId: string,
  method: PaymentLine["method"],
  amount: number,
): PaymentLine {
  const pos = method === "POS";
  const bank = pos ? entry.posBankAccount : entry.transferBankAccount;
  return {
    id: `${entry.id}-${pos ? "pos" : "transfer"}`,
    sourceId: entry.id,
    paymentId: entry.id,
    logDate: String(entry.logDate),
    createdAt: entry.createdAt,
    sourceType,
    method,
    label: pos ? "POS" : "Transfer",
    amount,
    bankName: bank?.bankName ?? "—",
    accountName: bank?.accountName ?? "—",
    accountNumber: bank?.accountNumber ?? "—",
    receiptUrl: (pos ? entry.posReceiptUrl : entry.transferReceiptUrl) ?? null,
    status: entry.status,
    recordedBy: entry.recordedBy ?? null,
    approvedBy: entry.approvedBy ?? null,
    reason: entry.reason ?? null,
    isCurrent: entry.id === currentId,
    reviews: [],
  };
}

export function buildPaymentLines(
  entry: PaymentEntry,
  sourceType: PaymentLine["sourceType"],
  currentId: string,
): PaymentLine[] {
  if (entry.payments && entry.payments.length > 0) {
    return entry.payments.map((payment) => ({
      id: payment.id,
      sourceId: entry.id,
      paymentId: payment.id,
      logDate: String(entry.logDate),
      createdAt: payment.createdAt || entry.createdAt,
      sourceType,
      method: payment.method,
      label: payment.method === "POS" ? "POS" : "Transfer",
      amount: Number(payment.amount),
      bankName: payment.bankAccount?.bankName ?? "—",
      accountName: payment.bankAccount?.accountName ?? "—",
      accountNumber: payment.bankAccount?.accountNumber ?? "—",
      receiptUrl: payment.receiptUrl ?? null,
      status: payment.status,
      recordedBy: entry.recordedBy ?? null,
      approvedBy: entry.approvedBy ?? null,
      reason: payment.reason ?? null,
      isCurrent: entry.id === currentId,
      reviews: payment.reviews ?? [],
    }));
  }

  // Older sales stored POS and transfer totals on the sale itself.
  const lines: PaymentLine[] = [];
  const pos = Number(entry.amountPos);
  const transfer = Number(entry.amountTransfer);
  if (pos > 0) lines.push(legacyLine(entry, sourceType, currentId, "POS", pos));
  if (transfer > 0) lines.push(legacyLine(entry, sourceType, currentId, "TRANSFER", transfer));
  return lines;
}

/** "POS" when there is one POS line, "POS 1", "POS 2" when there are several. */
export function numberPaymentLines(lines: PaymentLine[]): PaymentLine[] {
  const totals: Record<string, number> = {};
  for (const line of lines) {
    totals[line.method] = (totals[line.method] || 0) + 1;
  }
  const seen: Record<string, number> = {};
  return lines.map((line) => {
    seen[line.method] = (seen[line.method] || 0) + 1;
    const n = seen[line.method];
    const kind = line.method === "POS" ? "POS" : "Transfer";
    return { ...line, label: totals[line.method] > 1 ? `${kind} ${n}` : kind };
  });
}

/**
 * A debt repayment is shown inside its parent sale's flow, so the page always
 * shows the original sale and every repayment in date order.
 */
export function saleFlow(report: SalesReportRow) {
  const parent: PaymentEntry & { litersSold?: number; pricePerLiter?: number } =
    report.isDebtRepayment && report.parentSale ? report.parentSale : report;
  const parentRepayments =
    report.isDebtRepayment && report.parentSale ? report.parentSale.debtRepayments : report.debtRepayments;
  const children = [...(parentRepayments || [])].sort(
    (a, b) => new Date(a.logDate).getTime() - new Date(b.logDate).getTime(),
  );
  const paymentLines = numberPaymentLines([
    ...buildPaymentLines(parent, "INITIAL_SALE", report.id),
    ...children.flatMap((child) => buildPaymentLines(child, "DEBT_REPAYMENT", report.id)),
  ]);
  return { parent, children, paymentLines };
}

export function saleMetrics(
  parent: PaymentEntry,
  children: PaymentEntry[],
  paymentLines: PaymentLine[],
): SaleMetrics {
  const expected = Number(parent.litersSold) * Number(parent.pricePerLiter);
  const parentReceived = approvedReceived(parent);
  const approvedRepayments = children.reduce((sum, child) => sum + approvedReceived(child), 0);
  const sumOf = (method: PaymentLine["method"]) =>
    paymentLines.filter((line) => line.method === method).reduce((sum, line) => sum + line.amount, 0);
  const appliedCredit = Number(parent.appliedCredit || 0);
  const received = parentReceived + approvedRepayments + appliedCredit;
  return {
    expected,
    pos: sumOf("POS"),
    transfer: sumOf("TRANSFER"),
    received,
    outstanding: expected - received,
    litersSold: Number(parent.litersSold),
    pricePerLiter: Number(parent.pricePerLiter),
    repayments: children.length,
    pendingApprovals: paymentLines.filter((line) => line.status === "PENDING").length,
    appliedCredit,
  };
}

export type BalanceTone = "debt" | "overpaid" | "settled";

export function balanceSummary(metrics: SaleMetrics) {
  const tone: BalanceTone = metrics.outstanding > 0 ? "debt" : metrics.outstanding < 0 ? "overpaid" : "settled";
  return {
    tone,
    receivedLabel: metrics.pendingApprovals > 0 ? "Received amount" : "Reconciled amount",
    title: tone === "debt" ? "Debt" : "Balance",
    value: metrics.outstanding === 0 ? "Settled" : fmtMoney(Math.abs(metrics.outstanding)),
  };
}

/** The sale time, falling back to the dip closing and then the first payment. */
export function effectiveReportTime(report: Pick<SalesReportRow, "createdAt" | "dippingClosing" | "payments">) {
  return (
    formatTimeOnly(report.createdAt) ||
    (report.dippingClosing?.recordedAt ? formatTimeOnly(report.dippingClosing.recordedAt) : null) ||
    (report.payments?.[0]?.createdAt ? formatTimeOnly(report.payments[0].createdAt) : null)
  );
}

/** What a corrected closing dip would make the sale, or null for bad input. */
export function previewDipCorrection(dip: Pick<DippingAlert, "expectedOpening"> | null, input: string) {
  if (!dip || !input.trim()) return null;
  const left = Number(input.replace(/,/g, ""));
  if (!Number.isFinite(left) || left < 0) return null;
  return { left, newSold: Math.max(0, dip.expectedOpening - left) };
}
