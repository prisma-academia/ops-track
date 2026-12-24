import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { csvCell } from "@/lib/format/csv";
import { renderDocument, type DocumentModel } from "@/lib/documents/layout";
import { transporterStatement, type StatementEntry } from "@/lib/fleet/settlement";

/**
 * FLT-005 / FLT-012 follow-up: a transporter's monthly statement as a CSV or
 * PDF download, for staff (transporter page) and for the transporter itself
 * (portal). Both are built from `transporterStatement`, so the file always
 * matches the screen: opening balance, approved settlements (with their
 * deduction lines), payments, closing balance.
 */

export type StatementFormat = "csv" | "pdf";
type Statement = Awaited<ReturnType<typeof transporterStatement>>;

const money = (n: number) => `NGN ${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string) => iso.slice(0, 10);
const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "transporter";

/** A calendar month (YYYY-MM, default this month) as [from, to). */
export function statementMonth(month?: string | null) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7);
  const [y, mo] = m.split("-").map(Number);
  if (mo < 1 || mo > 12) throw new DomainError(400, "validation_error", "Use a month as YYYY-MM.");
  return { month: m, from: new Date(Date.UTC(y, mo - 1, 1)), to: new Date(Date.UTC(y, mo, 1)) };
}

/** A money cell written as a plain number, so a negative amount is not mistaken for a formula and quoted. */
type Amount = { amount: number };
const amt = (n: number): Amount => ({ amount: n });
const csvLine = (cells: Array<string | Amount>) => cells.map((c) => (typeof c === "string" ? csvCell(c) : c.amount.toFixed(2))).join(",") + "\r\n";

/** Pure: the statement as CSV rows (one per entry, then one per deduction line under its trip). */
export function statementCsv(st: Statement): string {
  let out = "\uFEFF" + csvLine(["Date", "Kind", "Item", "Trip", "Amount (NGN)", "Running balance (NGN)"]);
  let running = st.opening;
  out += csvLine([day(st.from), "opening", "Opening balance", "", "", amt(st.opening)]);
  for (const e of st.entries) {
    running = Math.round((running + e.amount) * 100) / 100;
    out += csvLine([day(e.date), e.kind, e.label, e.transportId ?? "", amt(e.amount), amt(running)]);
    for (const d of deductionLines(e)) out += csvLine([day(e.date), "deduction (included in the trip net)", d.label, e.transportId ?? "", amt(-d.amount), ""]);
  }
  out += csvLine([day(st.to), "closing", "Closing balance", "", "", amt(st.closing)]);
  return out;
}

function deductionLines(e: StatementEntry): Array<{ label: string; amount: number }> {
  return (e.lines?.deductions ?? []).map((l) => ({ label: l.label || "Deduction", amount: Number(l.amount ?? 0) }));
}

async function issuer(tenantId: string) {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, companyEmail: true, companyPhone: true, addressLine1: true, city: true, region: true } });
  if (!t) throw new DomainError(404, "not_found", "Workspace not found.");
  const lines = [t.addressLine1, [t.city, t.region].filter(Boolean).join(", "), [t.companyPhone, t.companyEmail].filter(Boolean).join(" · ")].filter((x): x is string => !!x);
  return { name: t.name, lines };
}

/** Pure: the statement laid out with the shared document layout (UX-010), without a verification QR code. */
export function statementModel(st: Statement, issuerInfo: { name: string; lines: string[] }, month: string): DocumentModel {
  const rows: string[][] = [[day(st.from), "Opening balance", "", money(st.opening)]];
  let running = st.opening;
  for (const e of st.entries) {
    running = Math.round((running + e.amount) * 100) / 100;
    rows.push([day(e.date), e.label, money(e.amount), money(running)]);
    for (const d of deductionLines(e)) rows.push(["", `   incl. deduction: ${d.label}`, money(-d.amount), ""]);
  }
  const settled = st.entries.filter((e) => e.kind === "settlement").reduce((s, e) => s + e.amount, 0);
  const paid = -st.entries.filter((e) => e.kind === "payment").reduce((s, e) => s + e.amount, 0);
  const adjusted = st.entries.filter((e) => e.kind === "adjustment").reduce((s, e) => s + e.amount, 0);
  return {
    title: "Statement",
    number: `TRS-${month.replace("-", "")}`,
    issuer: issuerInfo,
    party: { label: "Transporter", name: st.transporter.name, lines: [] },
    details: [
      ["Period", `${day(st.from)} to ${day(new Date(new Date(st.to).getTime() - 86_400_000).toISOString())}`],
      ["Settled trips", String(st.entries.filter((e) => e.kind === "settlement").length)],
      ["Payments", String(st.entries.filter((e) => e.kind === "payment").length)],
    ],
    columns: [
      { label: "Date", width: 70 },
      { label: "Item", width: 260 },
      { label: "Amount", width: 95, align: "right" },
      { label: "Balance", width: 95, align: "right" },
    ],
    rows,
    totals: [
      { label: "Opening balance", value: money(st.opening) },
      { label: "Approved settlements", value: money(settled) },
      { label: "Payments", value: money(-paid) },
      ...(adjusted ? [{ label: "Adjustments (disputes accepted)", value: money(adjusted) }] : []),
      { label: st.closing >= 0 ? "Owed to the transporter" : "Owed by the transporter", value: money(Math.abs(st.closing)), strong: true },
    ],
    notes: ["Approved trip settlements add to what is owed to the transporter; payments reduce it. Settlements waiting for approval or disputed are not included. Adjustments are disputes on approved settlements the company accepted, dated when accepted."],
  };
}

/** The statement file for one transporter and month. */
export async function transporterStatementFile(tenantId: string, transporterId: string, format: StatementFormat, month?: string | null): Promise<Response> {
  const r = statementMonth(month);
  const st = await transporterStatement(tenantId, transporterId, r.from, r.to);
  const base = `statement-${safe(st.transporter.name)}-${r.month}`;
  if (format === "csv") {
    return new Response(statementCsv(st), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${base}.csv"`, "cache-control": "no-store" },
    });
  }
  const pdf = await renderDocument(statementModel(st, await issuer(tenantId), r.month), { verifyUrl: null });
  return new Response(new Uint8Array(pdf), {
    headers: { "content-type": "application/pdf", "content-length": String(pdf.length), "content-disposition": `attachment; filename="${base}.pdf"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
