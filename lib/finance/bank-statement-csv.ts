import { parseCsv } from "@/lib/onboarding/imports";

/**
 * FIN-007 (US-4.3): read a bank statement exported as CSV. Nigerian banks
 * export different headers ("Trans Date / Value Date / Narration / Debit /
 * Credit / Balance", "Date / Description / Amount / Type", ...), often with a
 * few lines of account details above the table, so the header row is found
 * by its column names rather than assumed to be the first line. Dates are
 * read day first (DD/MM/YYYY, DD-MMM-YYYY) unless they are ISO.
 *
 * Pure: no database. MT940 and PDF statements are not read yet.
 */

export type ParsedStatementLine = {
  /** YYYY-MM-DD */
  valueDate: string;
  description: string;
  reference: string | null;
  /** Money in positive, money out negative. */
  amount: number;
  balance: number | null;
  /** 1-based line in the file, for error messages. */
  line: number;
};

export type ParsedStatement = {
  lines: ParsedStatementLine[];
  skipped: { line: number; reason: string }[];
  periodFrom: string | null;
  periodTo: string | null;
  columns: Record<string, string>;
};

export const STATEMENT_MAX_LINES = 5000;

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const HEADERS: Record<string, string[]> = {
  valueDate: ["value date", "valuedate", "val date"],
  date: ["trans date", "transaction date", "tran date", "txn date", "posting date", "post date", "date", "booking date", "entry date"],
  description: ["narration", "description", "details", "transaction details", "remarks", "particulars", "narrative", "memo", "transaction description"],
  reference: ["reference", "ref", "ref no", "reference no", "reference number", "transaction ref", "transaction reference", "cheque no", "chq no", "document no", "session id"],
  credit: ["credit", "credits", "cr", "credit amount", "deposit", "deposits", "money in", "lodgement", "lodgements", "paid in", "inflow"],
  debit: ["debit", "debits", "dr", "debit amount", "withdrawal", "withdrawals", "money out", "paid out", "outflow"],
  amount: ["amount", "transaction amount", "amount ngn", "amount naira"],
  type: ["type", "dr cr", "cr dr", "debit credit", "transaction type", "d c"],
  balance: ["balance", "running balance", "closing balance", "available balance", "book balance", "ledger balance"],
};

function findColumns(header: string[]): Record<string, number> | null {
  const cols: Record<string, number> = {};
  const cells = header.map(norm);
  for (const [key, names] of Object.entries(HEADERS)) {
    const idx = cells.findIndex((c, i) => names.includes(c) && !Object.values(cols).includes(i));
    if (idx >= 0) cols[key] = idx;
  }
  const hasDate = cols.valueDate !== undefined || cols.date !== undefined;
  const hasMoney = cols.credit !== undefined || cols.debit !== undefined || cols.amount !== undefined;
  return hasDate && hasMoney && cols.description !== undefined ? cols : null;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** A statement date: ISO, or day first (DD/MM/YYYY, DD-MM-YY, DD-MMM-YYYY, DD MMM YYYY). A time after it is ignored. */
export function parseStatementDate(raw: string): string | null {
  const s = raw.trim().split(/[ T](?=\d{1,2}:\d{2})/)[0].trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/., ]+(\d{2,4})$/);
  const month = m ? MONTHS[m[2].slice(0, 3).toLowerCase()] : undefined;
  if (m && month) return iso(+m[3], month, +m[1]);
  return null;
}

/** "1,250.00", "₦1,250", "(500.00)", "500.00 CR", "-500" → number; blank → null. */
export function parseStatementAmount(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  let s = raw.trim();
  if (!s || s === "-" || s === "--") return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  const suffix = s.match(/\s*(CR|DR)\.?$/i);
  if (suffix) { if (suffix[1].toUpperCase() === "DR") sign = -sign; s = s.slice(0, suffix.index); }
  s = s.replace(/₦|NGN|N(?=\d)|,|\s/gi, "");
  if (s.startsWith("-")) { sign = -sign; s = s.slice(1); }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100) / 100 * sign;
}

export function parseBankStatementCsv(text: string): ParsedStatement {
  const rows = parseCsv(text);
  let headerAt = -1;
  let cols: Record<string, number> | null = null;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    cols = findColumns(rows[i]);
    if (cols) { headerAt = i; break; }
  }
  if (!cols || headerAt < 0) {
    return { lines: [], skipped: [{ line: 0, reason: "No header row with a date, a description (narration) and a credit/debit or amount column was found." }], periodFrom: null, periodTo: null, columns: {} };
  }
  const header = rows[headerAt];
  const columns = Object.fromEntries(Object.entries(cols).map(([k, i]) => [k, header[i]?.trim() ?? ""]));
  const lines: ParsedStatementLine[] = [];
  const skipped: ParsedStatement["skipped"] = [];
  const dateCol = cols.valueDate ?? cols.date;

  for (let i = headerAt + 1; i < rows.length; i++) {
    const r = rows[i];
    const lineNo = i + 1;
    const rawDate = r[dateCol] ?? "";
    const valueDate = parseStatementDate(rawDate) ?? (cols.date !== undefined && cols.date !== dateCol ? parseStatementDate(r[cols.date] ?? "") : null);
    const description = (r[cols.description] ?? "").trim().replace(/\s+/g, " ");
    if (!valueDate) {
      // Opening/closing balance and total rows have no date; only report rows that look like transactions.
      if (rawDate.trim() && !/balance|total|brought|carried/i.test(r.join(" "))) skipped.push({ line: lineNo, reason: `Date "${rawDate.trim()}" isn't one we can read.` });
      continue;
    }
    let amount: number | null = null;
    if (cols.credit !== undefined || cols.debit !== undefined) {
      const cr = parseStatementAmount(cols.credit !== undefined ? r[cols.credit] : undefined);
      const dr = parseStatementAmount(cols.debit !== undefined ? r[cols.debit] : undefined);
      if (cr && Math.abs(cr) > 0) amount = Math.abs(cr);
      else if (dr && Math.abs(dr) > 0) amount = -Math.abs(dr);
    }
    if (amount === null && cols.amount !== undefined) {
      const a = parseStatementAmount(r[cols.amount]);
      if (a !== null) {
        const type = cols.type !== undefined ? norm(r[cols.type] ?? "") : "";
        amount = /^(d|dr|debit|withdrawal)/.test(type) ? -Math.abs(a) : /^(c|cr|credit|deposit)/.test(type) ? Math.abs(a) : a;
      }
    }
    if (amount === null || amount === 0) {
      if (description && !/balance|total|brought|carried/i.test(description)) skipped.push({ line: lineNo, reason: "No credit or debit amount." });
      continue;
    }
    if (lines.length >= STATEMENT_MAX_LINES) {
      skipped.push({ line: lineNo, reason: `Only the first ${STATEMENT_MAX_LINES} transactions of a file are read. Split the statement.` });
      break;
    }
    const reference = cols.reference !== undefined ? (r[cols.reference] ?? "").trim() || null : null;
    lines.push({ valueDate, description: description || "(no narration)", reference, amount, balance: cols.balance !== undefined ? parseStatementAmount(r[cols.balance]) : null, line: lineNo });
  }
  const dates = lines.map((l) => l.valueDate).sort();
  return { lines, skipped, periodFrom: dates[0] ?? null, periodTo: dates[dates.length - 1] ?? null, columns };
}
