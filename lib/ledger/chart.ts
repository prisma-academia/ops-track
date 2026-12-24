import type { LedgerAccountType } from "@/lib/generated/prisma/client";

/**
 * DM-003: the default chart of accounts (`09` §4.2), seeded per tenant the
 * first time the tenant posts (and editable afterwards: names can change,
 * system accounts cannot be deleted). Codes are stable: posting rules refer
 * to them. Station, bank and party sub-accounts are created on demand as
 * `<code>-<dimension id>` under their parent.
 */
export type ChartEntry = { code: string; name: string; type: LedgerAccountType; subtype?: string; isControl?: boolean };

export const DEFAULT_CHART: readonly ChartEntry[] = [
  { code: "1000", name: "Cash on hand", type: "ASSET", subtype: "cash" },
  { code: "1010", name: "Cash in transit (lodgements pending)", type: "ASSET", subtype: "cash" },
  { code: "1100", name: "Bank accounts", type: "ASSET", subtype: "bank" },
  { code: "1150", name: "POS settlement receivable", type: "ASSET", subtype: "receivable" },
  { code: "1200", name: "Accounts receivable: customers and clients", type: "ASSET", subtype: "receivable", isControl: true },
  { code: "1210", name: "Staff receivables (cash shortages)", type: "ASSET", subtype: "receivable" },
  { code: "1220", name: "Transporter receivables", type: "ASSET", subtype: "receivable" },
  // FIN-011: WHT clients withheld from our invoices (credit notes we claim against our own tax).
  { code: "1230", name: "WHT credits receivable", type: "ASSET", subtype: "tax" },
  { code: "1300", name: "Inventory: station tanks", type: "ASSET", subtype: "inventory" },
  { code: "1310", name: "Inventory: in transit", type: "ASSET", subtype: "inventory" },
  // Q18 (DM-007/DM-008/DM-009): every litre ordered and not yet lifted, paid or not, at order cost.
  { code: "1320", name: "Inventory at depot (ordered, not lifted)", type: "ASSET", subtype: "inventory" },
  { code: "1400", name: "Supplier prepayments and deposits", type: "ASSET", subtype: "prepayment" },
  { code: "2000", name: "Accounts payable: suppliers", type: "LIABILITY", subtype: "payable", isControl: true },
  { code: "2010", name: "Transporter payables", type: "LIABILITY", subtype: "payable" },
  { code: "2100", name: "Customer deposits and wallets", type: "LIABILITY", subtype: "deposit" },
  { code: "2200", name: "VAT output", type: "LIABILITY", subtype: "tax" },
  { code: "2210", name: "WHT payable", type: "LIABILITY", subtype: "tax" },
  { code: "3000", name: "Owner's equity", type: "EQUITY" },
  { code: "3100", name: "Owner drawings", type: "EQUITY" },
  { code: "3900", name: "Opening balance equity", type: "EQUITY" },
  { code: "4000", name: "Fuel sales: retail", type: "REVENUE", subtype: "sales" },
  { code: "4010", name: "Fuel sales: wholesale and deliveries", type: "REVENUE", subtype: "sales" },
  { code: "4100", name: "Haulage income", type: "REVENUE" },
  { code: "4900", name: "Stock gains", type: "REVENUE" },
  { code: "4910", name: "Cash over", type: "REVENUE" },
  // FIN-007: interest the bank pays, from explained statement lines.
  { code: "4920", name: "Interest income", type: "REVENUE" },
  { code: "5000", name: "Cost of fuel sold", type: "EXPENSE", subtype: "cogs" },
  { code: "5100", name: "Transport cost", type: "EXPENSE" },
  { code: "5200", name: "Product losses", type: "EXPENSE" },
  { code: "6000", name: "Operating expenses", type: "EXPENSE", subtype: "opex" },
  // FIN-007/FIN-008: what the acquirer keeps from POS settlements.
  { code: "6010", name: "Bank and card charges", type: "EXPENSE", subtype: "opex" },
  // FIN-007: interest the bank charges (overdrafts, loans), from explained statement lines.
  { code: "6020", name: "Interest and finance costs", type: "EXPENSE" },
  // Q2 (FIN-002): unpaid client invoices written off (and VAT absorbed when VAT is not reversed).
  { code: "6100", name: "Bad debts", type: "EXPENSE", subtype: "opex" },
];

/**
 * Q18: default names that were retired. A tenant account still carrying an
 * old default name is renamed by ensureChart; a name the tenant chose itself
 * is left alone.
 */
export const LEGACY_DEFAULT_NAMES: Readonly<Record<string, readonly string[]>> = {
  "1320": ["Inventory: depot (paid, not lifted)"],
};

export type AccountCode = (typeof DEFAULT_CHART)[number]["code"];

const BY_CODE = new Map(DEFAULT_CHART.map((a) => [a.code, a]));
export const chartEntry = (code: string): ChartEntry | undefined => BY_CODE.get(code);
