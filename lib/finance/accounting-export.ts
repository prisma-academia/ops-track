import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { trialBalance } from "@/lib/ledger/post";
import { csvCell } from "@/lib/format/csv";
import { buildXlsx, type Cell, type Sheet } from "@/lib/format/xlsx";

/**
 * FIN-010 (US-13.4, `13` B4): ledger exports for the accountant, per period.
 *
 *   journal        every journal line in the period (date, number, source,
 *                  account, the accountant's own code, debit, credit, dimensions)
 *   trial-balance  totals per account up to the end of the period
 *   chart          the chart of accounts with the mapping
 *
 * The mapping is `LedgerAccount.externalCode`: the code the account has in
 * the accountant's chart (QuickBooks, Sage, Zoho). Exports carry both codes,
 * so an import into another tool can use either. CSV or XLSX.
 */

export type ExportKind = "journal" | "trial-balance" | "chart";
export type ExportFormat = "csv" | "xlsx";

/** One export is capped; a busy business exports month by month. */
export const ACCOUNTING_EXPORT_MAX_LINES = 100_000;

const r2 = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

export function periodRange(period: string): { from: string; to: string } {
  const m = period.match(/^(\d{4})-(\d{2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new DomainError(400, "validation_error", "The period is a month, YYYY-MM.");
  const last = new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` };
}

async function journalSheet(tenantId: string, period: string): Promise<Sheet> {
  const lines = await prisma.journalLine.findMany({
    where: { tenantId, journal: { period } },
    orderBy: [{ journal: { number: "asc" } }, { lineNo: "asc" }],
    take: ACCOUNTING_EXPORT_MAX_LINES + 1,
    select: {
      lineNo: true, debit: true, credit: true, stationId: true, tripId: true, partyType: true, partyId: true, productCode: true, litres: true, memo: true,
      account: { select: { code: true, externalCode: true, name: true } },
      journal: { select: { number: true, businessDate: true, sourceType: true, sourceId: true, description: true, status: true, reversalOfId: true } },
    },
  });
  if (lines.length > ACCOUNTING_EXPORT_MAX_LINES) throw new DomainError(413, "export_too_large", `This period has more than ${ACCOUNTING_EXPORT_MAX_LINES.toLocaleString("en-NG")} journal lines. Ask support for a bulk export.`);
  const stationIds = [...new Set(lines.map((l) => l.stationId).filter((s): s is string => !!s))];
  const stations = stationIds.length ? await prisma.station.findMany({ where: { tenantId, id: { in: stationIds } }, select: { id: true, name: true } }) : [];
  const stationName = new Map(stations.map((s) => [s.id, s.name]));
  return {
    name: `Journal ${period}`,
    header: ["Date", "Journal no", "Line", "Source", "Source id", "Description", "Account code", "External code", "Account", "Debit", "Credit", "Station", "Trip", "Party type", "Party id", "Product", "Litres", "Memo", "Status"],
    rows: lines.map((l) => [
      l.journal.businessDate.toISOString().slice(0, 10), l.journal.number, l.lineNo, l.journal.sourceType, l.journal.sourceId, l.journal.description,
      l.account.code, l.account.externalCode, l.account.name, r2(l.debit), r2(l.credit),
      l.stationId ? stationName.get(l.stationId) ?? l.stationId : null, l.tripId, l.partyType, l.partyId, l.productCode, l.litres === null ? null : Number(l.litres), l.memo,
      l.journal.reversalOfId ? "REVERSAL" : l.journal.status,
    ] as Cell[]),
  };
}

async function trialBalanceSheet(tenantId: string, period: string): Promise<Sheet> {
  const { to } = periodRange(period);
  const tb = await trialBalance(tenantId, to);
  const ext = await prisma.ledgerAccount.findMany({ where: { tenantId, id: { in: tb.rows.map((r) => r.accountId) } }, select: { id: true, externalCode: true } });
  const extBy = new Map(ext.map((a) => [a.id, a.externalCode]));
  return {
    name: `Trial balance ${to}`,
    header: ["Account code", "External code", "Account", "Type", "Debit", "Credit", "Balance"],
    rows: [
      ...tb.rows.map((r) => [r.code, extBy.get(r.accountId) ?? null, r.name, r.type, r2(r.debit), r2(r.credit), r2(r.balance)] as Cell[]),
      ["", "", "Total", "", r2(tb.debit), r2(tb.credit), null],
    ],
  };
}

async function chartSheet(tenantId: string): Promise<Sheet> {
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId }, orderBy: { code: "asc" }, select: { code: true, externalCode: true, name: true, type: true, subtype: true, isActive: true, isControl: true } });
  return {
    name: "Chart of accounts",
    header: ["Account code", "External code", "Account", "Type", "Subtype", "Control account", "Active"],
    rows: accounts.map((a) => [a.code, a.externalCode, a.name, a.type, a.subtype, a.isControl ? "yes" : "no", a.isActive ? "yes" : "no"] as Cell[]),
  };
}

export async function buildAccountingExport(tenantId: string, kind: ExportKind, period: string): Promise<Sheet> {
  periodRange(period);
  if (kind === "journal") return journalSheet(tenantId, period);
  if (kind === "trial-balance") return trialBalanceSheet(tenantId, period);
  return chartSheet(tenantId);
}

/** A file-name-safe version of an export's name. */
export const exportFileBase = (baseName: string) => baseName.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "") || "export";

/** A sheet as CSV text (with BOM). Numbers stay numbers (a negative balance must not be quoted as text); text is neutralised against formulas. */
export function sheetCsv(sheet: Sheet): string {
  const line = (cells: readonly Cell[]) => cells.map((c) => (typeof c === "number" ? String(c) : csvCell(c instanceof Date ? c.toISOString().slice(0, 10) : c))).join(",") + "\r\n";
  return "\uFEFF" + line(sheet.header) + sheet.rows.map(line).join("");
}

export function exportResponse(sheet: Sheet, format: ExportFormat, baseName: string): Response {
  const safe = exportFileBase(baseName);
  if (format === "xlsx") {
    const body = buildXlsx([sheet]);
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="opstrack-${safe}.xlsx"`,
        "cache-control": "no-store",
      },
    });
  }
  const text = sheetCsv(sheet);
  return new Response(text, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="opstrack-${safe}.csv"`, "cache-control": "no-store" },
  });
}

/** The mapping screen: every account with its external code and whether it has postings. */
export async function accountMapping(tenantId: string) {
  const [accounts, used] = await Promise.all([
    prisma.ledgerAccount.findMany({ where: { tenantId }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true, externalCode: true, isActive: true } }),
    prisma.journalLine.groupBy({ by: ["accountId"], where: { tenantId }, _count: true }),
  ]);
  const count = new Map(used.map((u) => [u.accountId, u._count]));
  return accounts.map((a) => ({ ...a, lines: count.get(a.id) ?? 0 }));
}

export async function saveAccountMapping(tenantId: string, mappings: { accountId: string; externalCode: string | null }[]) {
  const ids = mappings.map((m) => m.accountId);
  const found = await prisma.ledgerAccount.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, externalCode: true } });
  if (found.length !== new Set(ids).size) throw new DomainError(400, "ledger_account_not_found", "One of the accounts doesn't exist.");
  const before = new Map(found.map((a) => [a.id, a.externalCode]));
  const changed = mappings.filter((m) => (m.externalCode?.trim() || null) !== (before.get(m.accountId) ?? null));
  await prisma.$transaction(changed.map((m) => prisma.ledgerAccount.update({ where: { id: m.accountId }, data: { externalCode: m.externalCode?.trim() || null } })));
  return { changed: changed.length, changes: changed.map((m) => ({ accountId: m.accountId, from: before.get(m.accountId) ?? null, to: m.externalCode?.trim() || null })) };
}
