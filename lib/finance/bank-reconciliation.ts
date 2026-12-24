import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, hasPermission, type TenantActor } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, fromDbDate, toDbDate, addDays, type BusinessDate } from "@/lib/shared/time";
import { decideCash } from "@/lib/station/cash";
import { recordClientPayment, PAYABLE_INVOICE_STATUSES } from "@/lib/commercial/client-payments";
import { postPosSettlementQuietly } from "@/lib/ledger/pos-settlement";
import { bankLineCategoryOf, postExplainedBankLineQuietly } from "@/lib/ledger/bank-lines";
import type { BankLineCategory } from "@/lib/ledger/posting-rules";
import { parseBankStatementCsv } from "./bank-statement-csv";
import { assertPeriodOpen } from "./periods";
import { getComplianceSettings } from "@/lib/platform/settings-compliance";
import { DEFAULT_POS_FEE, confidentMatches, scoreCandidate, squash, suggestMatches, type MatchCandidate, type MatchSuggestion } from "./bank-match";

/**
 * FIN-007 (US-4.3, `13` B1): bank statement import and reconciliation.
 *
 *   import  CSV → lines (one per transaction; overlapping statements don't
 *           count a line twice; the same file can't be imported twice)
 *   match   each money-in line to one thing the books expect at the bank:
 *           a lodgement (confirms it, same separation of duties as by hand),
 *           a POS settlement (station × settlement account × sale date, FIN-008),
 *           a transfer sale payment, or a client payment found by the client's
 *           transfer code or invoice number (FIN-009: records the payment)
 *   explain bank charges, interest, owner transfers: matched as "other" with a note
 *           and a category; charges, interest and owner money post a journal
 *           (lib/ledger/bank-lines.ts), "other" posts nothing
 *   ignore  lines that need nothing (with a note)
 *
 * One target, one line (database unique). Matching is reversible except for a
 * client payment, which is money on the client's account and is reversed there.
 */

const n = (v: unknown) => Number(v ?? 0);

type Account = { id: string; scope: "STATION" | "FLEET"; bankName: string; accountName: string; accountNumber: string };

export async function bankAccountFor(actor: TenantActor, bankAccountId: string, write: boolean): Promise<Account> {
  const a = await prisma.bankAccount.findFirst({ where: { id: bankAccountId, tenantId: actor.tenantId }, select: { id: true, scope: true, bankName: true, accountName: true, accountNumber: true } });
  if (!a) throw new DomainError(404, "not_found", "Bank account not found.");
  const key = a.scope === "STATION"
    ? (write ? PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key : PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key)
    : (write ? PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_WRITE.key : PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_READ.key);
  if (!hasPermission(actor, key)) throw new DomainError(403, "forbidden", `You need ${a.scope === "STATION" ? "station" : "fleet"} bank account rights for this account.`);
  return a;
}

/** Accounts the person may reconcile (read), for the account picker. */
export async function reconcilableAccounts(actor: TenantActor) {
  const scopes: ("STATION" | "FLEET")[] = [];
  if (hasPermission(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key)) scopes.push("STATION");
  if (hasPermission(actor, PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_READ.key)) scopes.push("FLEET");
  if (!scopes.length) return [];
  const rows = await prisma.bankAccount.findMany({
    where: { tenantId: actor.tenantId, scope: { in: scopes } },
    select: { id: true, scope: true, bankName: true, accountName: true, accountNumber: true, isActive: true },
    orderBy: [{ isActive: "desc" }, { bankName: "asc" }],
  });
  return rows.map((a) => ({ id: a.id, scope: a.scope, isActive: a.isActive, label: `${a.bankName} · ${a.accountName} · ****${a.accountNumber.slice(-4)}` }));
}

// ---------------------------------------------------------------- import

export type ImportInput = { bankAccountId: string; fileName: string; content: string };

function fingerprints(lines: { valueDate: string; amount: number; description: string; reference: string | null }[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `${l.valueDate}|${l.amount.toFixed(2)}|${squash(l.description).slice(0, 120)}|${squash(l.reference ?? "")}`;
    const k = (seen.get(base) ?? 0) + 1;
    seen.set(base, k);
    return `${base}|#${k}`;
  });
}

export async function importStatement(actor: TenantActor, input: ImportInput) {
  const account = await bankAccountFor(actor, input.bankAccountId, true);
  const fileHash = createHash("sha256").update(input.content).digest("hex");
  const already = await prisma.bankStatement.findFirst({ where: { tenantId: actor.tenantId, bankAccountId: account.id, fileHash }, select: { id: true, createdAt: true } });
  if (already) throw new DomainError(409, "statement_already_imported", `This file was already imported on ${already.createdAt.toISOString().slice(0, 10)}.`);

  const parsed = parseBankStatementCsv(input.content);
  if (!parsed.lines.length) throw new DomainError(400, "statement_unreadable", parsed.skipped[0]?.reason ?? "No transactions were found in this file.");
  const prints = fingerprints(parsed.lines);

  const result = await prisma.$transaction(async (tx) => {
    const statement = await tx.bankStatement.create({
      data: {
        tenantId: actor.tenantId,
        bankAccountId: account.id,
        fileName: input.fileName.slice(0, 200),
        fileHash,
        format: "CSV",
        periodFrom: parsed.periodFrom ? toDbDate(parsed.periodFrom as BusinessDate) : null,
        periodTo: parsed.periodTo ? toDbDate(parsed.periodTo as BusinessDate) : null,
        importedById: actor.userId,
      },
    });
    const created = await tx.bankStatementLine.createMany({
      data: parsed.lines.map((l, i) => ({
        tenantId: actor.tenantId,
        statementId: statement.id,
        bankAccountId: account.id,
        valueDate: toDbDate(l.valueDate as BusinessDate),
        description: l.description.slice(0, 2000),
        reference: l.reference?.slice(0, 200) ?? null,
        amount: l.amount,
        balance: l.balance,
        fingerprint: prints[i],
      })),
      skipDuplicates: true,
    });
    const duplicates = parsed.lines.length - created.count;
    await tx.bankStatement.update({ where: { id: statement.id }, data: { lineCount: created.count, duplicateCount: duplicates } });
    return { statementId: statement.id, imported: created.count, duplicates };
  }).catch((e) => {
    if ((e as { code?: string })?.code === "P2002") throw new DomainError(409, "statement_already_imported", "This file was already imported.");
    throw e;
  });
  return { ...result, periodFrom: parsed.periodFrom, periodTo: parsed.periodTo, columns: parsed.columns, skipped: parsed.skipped.slice(0, 20), skippedCount: parsed.skipped.length };
}

// ---------------------------------------------------------------- candidates

/** Everything the books expect at this bank account between two dates (unmatched only). */
export async function gatherCandidates(tenantId: string, bankAccountId: string, from: BusinessDate, to: BusinessDate): Promise<MatchCandidate[]> {
  const policy = await getTenantPolicy(tenantId);
  const tz = policy.timezone;
  const start = toDbDate(addDays(from, -10));
  const end = toDbDate(addDays(to, 1));
  const matched = await prisma.bankStatementLine.findMany({
    where: { tenantId, status: "MATCHED", matchTargetType: { in: ["CashMovement", "PosSettlement", "SalesPayment", "Transaction", "Journal"] } },
    select: { matchTargetType: true, matchTargetId: true },
  });
  const taken = new Set(matched.map((m) => `${m.matchTargetType}:${m.matchTargetId}`));
  const out: MatchCandidate[] = [];

  const [lodgements, terminals, transfers, clients, invoices, paidOut, drawings] = await Promise.all([
    prisma.cashMovement.findMany({
      where: { tenantId, bankAccountId, type: "LODGEMENT", status: { in: ["RECORDED", "CONFIRMED", "DISPUTED"] }, occurredAt: { gte: start, lt: end } },
      select: { id: true, amount: true, occurredAt: true, reference: true, status: true, station: { select: { name: true } } },
    }),
    prisma.posTerminal.findMany({ where: { tenantId, bankAccountId, isActive: true }, select: { id: true, terminalId: true, stationId: true, settlementLagDays: true, station: { select: { name: true } } } }),
    prisma.salesPayment.findMany({
      where: { tenantId, bankAccountId, method: "TRANSFER", status: { not: "REJECTED" }, salesLog: { logDate: { gte: start, lt: end } } },
      select: { id: true, amount: true, status: true, salesLog: { select: { logDate: true, station: { select: { name: true } } } } },
    }),
    prisma.client.findMany({ where: { tenantId, paymentCode: { not: null } }, select: { id: true, paymentCode: true, companyName: true, email: true } }),
    prisma.clientInvoice.findMany({
      where: { tenantId, status: { in: PAYABLE_INVOICE_STATUSES as never }, issuedAt: { not: null } },
      select: { id: true, clientId: true, invoiceNumber: true, totalAmount: true, amountPaid: true, client: { select: { companyName: true, email: true } } },
      take: 5000,
    }),
    // FIN-007: money out of this account the books already hold (supplier, transporter and expense payments).
    prisma.transaction.findMany({
      where: { tenantId, bankAccountId, type: "OUTFLOW", amount: { gt: 0 }, createdAt: { gte: start, lt: end } },
      select: { id: true, amount: true, category: true, reference: true, description: true, createdAt: true },
      take: 5000,
    }),
    // FIN-004: owner drawings name the bank account they came from (journal sourceId).
    prisma.journal.findMany({
      where: { tenantId, sourceType: "OwnerDrawing", sourceId: bankAccountId, status: "POSTED", reversalOfId: null, reversedBy: { is: null }, businessDate: { gte: start, lt: end } },
      select: { id: true, number: true, businessDate: true, description: true, lines: { select: { debit: true, account: { select: { code: true } } } } },
      take: 2000,
    }),
  ]);

  for (const t of paidOut) {
    if (taken.has(`Transaction:${t.id}`)) continue;
    out.push({
      kind: "PAYMENT_OUT", targetType: "Transaction", targetId: t.id, amount: n(t.amount), date: businessDateOf(t.createdAt, tz), window: [0, 4],
      tokens: t.reference ? [t.reference] : [],
      label: `${OUT_LABEL[t.category] ?? "Payment"}${t.reference ? ` ${t.reference}` : ""}${t.description ? ` · ${t.description.slice(0, 60)}` : ""}`,
      detail: { category: t.category },
    });
  }
  for (const j of drawings) {
    if (taken.has(`Journal:${j.id}`)) continue;
    const drawn = j.lines.filter((l) => l.account.code === "3100").reduce((s, l) => s + n(l.debit), 0);
    if (!(drawn > 0)) continue;
    out.push({
      kind: "PAYMENT_OUT", targetType: "Journal", targetId: j.id, amount: Math.round(drawn * 100) / 100, date: fromDbDate(j.businessDate), window: [0, 4], tokens: [],
      label: `Owner drawing (journal ${j.number})${j.description ? ` · ${j.description.slice(0, 60)}` : ""}`,
    });
  }

  for (const m of lodgements) {
    if (taken.has(`CashMovement:${m.id}`)) continue;
    out.push({
      kind: "LODGEMENT", targetType: "CashMovement", targetId: m.id, amount: n(m.amount), date: businessDateOf(m.occurredAt, tz), window: [0, 3],
      tokens: m.reference ? [m.reference] : [],
      label: `Lodgement ${m.reference ?? ""} · ${m.station.name}${m.status === "CONFIRMED" ? " (already confirmed)" : ""}`.trim(),
      detail: { lodgementStatus: m.status },
    });
  }

  // FIN-008: POS money settles per terminal; terminals of one station into one account are settled together.
  const groups = new Map<string, { stationId: string; stationName: string; terminals: string[]; lag: number }>();
  for (const t of terminals) {
    const g = groups.get(t.stationId) ?? { stationId: t.stationId, stationName: t.station.name, terminals: [], lag: t.settlementLagDays };
    g.terminals.push(t.terminalId);
    g.lag = Math.min(g.lag, t.settlementLagDays);
    groups.set(t.stationId, g);
  }
  if (groups.size) {
    const sums = await posTakings(tenantId, bankAccountId, [...groups.keys()], start, end);
    for (const s of sums) {
      const g = groups.get(s.stationId)!;
      const targetId = posSettlementKey(s.stationId, bankAccountId, s.date);
      if (taken.has(`PosSettlement:${targetId}`)) continue;
      out.push({
        kind: "POS_SETTLEMENT", targetType: "PosSettlement", targetId, amount: s.amount, date: s.date, window: [g.lag, g.lag + 3],
        tokens: g.terminals, feeTolerance: DEFAULT_POS_FEE,
        label: `POS takings ${s.date} · ${g.stationName} (${g.terminals.join(", ")})`,
        detail: { stationId: s.stationId, saleDate: s.date, terminals: g.terminals, expected: s.amount, payments: s.count },
      });
    }
  }

  for (const p of transfers) {
    if (taken.has(`SalesPayment:${p.id}`)) continue;
    const date = fromDbDate(p.salesLog.logDate);
    out.push({
      kind: "TRANSFER", targetType: "SalesPayment", targetId: p.id, amount: n(p.amount), date, window: [0, 2], tokens: [],
      label: `Transfer sale ${date} · ${p.salesLog.station.name}${p.status === "PENDING" ? " (not yet verified)" : ""}`,
    });
  }

  // FIN-009: the payer is identified by the narration, not the amount.
  for (const c of clients) {
    out.push({
      kind: "CLIENT_PAYMENT", targetType: "Client", targetId: c.id, amount: null, date: null, window: [0, 0], tokens: [c.paymentCode!],
      label: `Client ${c.companyName || c.email} (code ${c.paymentCode})`, detail: { clientId: c.id },
    });
  }
  for (const inv of invoices) {
    if (!inv.invoiceNumber.startsWith("INV-")) continue;
    out.push({
      kind: "CLIENT_PAYMENT", targetType: "ClientInvoice", targetId: inv.id, amount: Math.round((n(inv.totalAmount) - n(inv.amountPaid)) * 100) / 100, date: null, window: [0, 0],
      tokens: [inv.invoiceNumber],
      label: `Invoice ${inv.invoiceNumber} · ${inv.client.companyName || inv.client.email}`, detail: { clientId: inv.clientId, invoiceId: inv.id },
    });
  }
  return out;
}

const OUT_LABEL: Partial<Record<string, string>> = {
  SUPPLIER_PAYMENT: "Supplier payment", TRANSPORT_PAYMENT: "Transporter payment", STATION_EXPENSE: "Station expense", FLEET_EXPENSE: "Fleet expense",
  EXPENSE: "Expense", SALARY_PAYMENT: "Salary", ASSET_PURCHASE: "Asset purchase", PRODUCT_SUPPLY: "Product supply", OTHER_OUTFLOW: "Payment",
};

export const posSettlementKey = (stationId: string, bankAccountId: string, date: string) => `${stationId}:${bankAccountId}:${date}`;

/** POS takings per station and sale date into one settlement account (rejected payments left out). */
export async function posTakings(tenantId: string, bankAccountId: string, stationIds: string[], start: Date, end: Date) {
  const rows = await prisma.salesPayment.findMany({
    where: { tenantId, bankAccountId, method: "POS", status: { not: "REJECTED" }, salesLog: { stationId: { in: stationIds }, logDate: { gte: start, lt: end } } },
    select: { amount: true, salesLog: { select: { stationId: true, logDate: true } } },
  });
  const by = new Map<string, { stationId: string; date: string; amount: number; count: number }>();
  for (const r of rows) {
    const date = fromDbDate(r.salesLog.logDate);
    const k = `${r.salesLog.stationId}:${date}`;
    const g = by.get(k) ?? { stationId: r.salesLog.stationId, date, amount: 0, count: 0 };
    g.amount = Math.round((g.amount + n(r.amount)) * 100) / 100;
    g.count++;
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- read

export type LineView = {
  id: string; valueDate: string; description: string; reference: string | null; amount: number; balance: number | null;
  status: "UNMATCHED" | "MATCHED" | "IGNORED"; matchKind: string | null; matchLabel: string | null; matchConfidence: number | null; note: string | null;
  /** FIN-007: what an explained line was booked as (null for other matches). */
  category: BankLineCategory | null;
  matchedAt: string | null; suggestions: Pick<MatchSuggestion, "kind" | "targetType" | "targetId" | "label" | "confidence" | "reasons" | "difference">[];
};

export async function reconciliationView(actor: TenantActor, bankAccountId: string, filter: { status?: "UNMATCHED" | "MATCHED" | "IGNORED" | "ALL"; limit?: number }) {
  const account = await bankAccountFor(actor, bankAccountId, false);
  const tenantId = actor.tenantId;
  const where = { tenantId, bankAccountId: account.id, ...(filter.status && filter.status !== "ALL" ? { status: filter.status } : {}) };
  const [lines, totals, statements] = await Promise.all([
    prisma.bankStatementLine.findMany({ where, orderBy: [{ valueDate: "desc" }, { createdAt: "asc" }], take: Math.min(filter.limit ?? 200, 500) }),
    prisma.bankStatementLine.groupBy({ by: ["status"], where: { tenantId, bankAccountId: account.id }, _sum: { amount: true }, _count: true }),
    prisma.bankStatement.findMany({ where: { tenantId, bankAccountId: account.id }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, fileName: true, periodFrom: true, periodTo: true, lineCount: true, duplicateCount: true, createdAt: true } }),
  ]);

  const open = lines.filter((l) => l.status === "UNMATCHED" && n(l.amount) !== 0);
  let candidates: MatchCandidate[] = [];
  if (open.length) {
    const dates = open.map((l) => fromDbDate(l.valueDate)).sort();
    candidates = await gatherCandidates(tenantId, account.id, dates[0], dates[dates.length - 1]);
  }
  const summary = { UNMATCHED: { count: 0, amount: 0 }, MATCHED: { count: 0, amount: 0 }, IGNORED: { count: 0, amount: 0 } };
  for (const t of totals) summary[t.status] = { count: t._count, amount: n(t._sum.amount) };

  const view: LineView[] = lines.map((l) => {
    const detail = (l.matchDetail ?? {}) as { label?: string };
    const suggestions = l.status === "UNMATCHED" && n(l.amount) !== 0
      ? suggestMatches({ amount: n(l.amount), valueDate: fromDbDate(l.valueDate), description: l.description, reference: l.reference }, candidates)
          .map(({ kind, targetType, targetId, label, confidence, reasons, difference }) => ({ kind, targetType, targetId, label, confidence, reasons, difference }))
      : [];
    return {
      id: l.id, valueDate: fromDbDate(l.valueDate), description: l.description, reference: l.reference, amount: n(l.amount), balance: l.balance === null ? null : n(l.balance),
      status: l.status, matchKind: l.matchKind, matchLabel: detail.label ?? null, matchConfidence: l.matchConfidence, note: l.note, matchedAt: l.matchedAt?.toISOString() ?? null, suggestions,
      category: l.matchKind === "OTHER" ? bankLineCategoryOf(l.matchDetail) ?? "OTHER" : null,
    };
  });

  return {
    account: { id: account.id, scope: account.scope, label: `${account.bankName} · ${account.accountName} · ****${account.accountNumber.slice(-4)}` },
    summary,
    statements: statements.map((s) => ({ ...s, periodFrom: s.periodFrom ? fromDbDate(s.periodFrom) : null, periodTo: s.periodTo ? fromDbDate(s.periodTo) : null, createdAt: s.createdAt.toISOString() })),
    lines: view,
    confidentCount: confidentMatches(open.map((l) => ({ id: l.id, amount: n(l.amount), valueDate: fromDbDate(l.valueDate), description: l.description, reference: l.reference })), candidates, (await getComplianceSettings()).bankMatchThreshold).size,
  };
}

// ---------------------------------------------------------------- write

type LineRow = NonNullable<Awaited<ReturnType<typeof prisma.bankStatementLine.findFirst>>>;

async function loadOpenLine(actor: TenantActor, lineId: string): Promise<LineRow> {
  const line = await prisma.bankStatementLine.findFirst({ where: { id: lineId, tenantId: actor.tenantId } });
  if (!line) throw new DomainError(404, "not_found", "Statement line not found.");
  await bankAccountFor(actor, line.bankAccountId, true);
  if (line.status !== "UNMATCHED") throw new DomainError(409, "line_already_matched", "This line has already been matched or set aside. Undo that first.");
  return line;
}

const CLEARED = { status: "UNMATCHED" as const, matchKind: null, matchTargetType: null, matchTargetId: null, matchDetail: Prisma.DbNull, matchConfidence: null, matchedById: null, matchedAt: null, note: null };

async function claim(line: LineRow, data: { status: "MATCHED" | "IGNORED"; matchKind?: "LODGEMENT" | "POS_SETTLEMENT" | "TRANSFER" | "CLIENT_PAYMENT" | "PAYMENT_OUT" | "OTHER"; matchTargetType?: string; matchTargetId?: string; matchDetail?: object; matchConfidence?: number; matchedById: string; note?: string | null }) {
  // FIN-007: lines dated in a closed month are locked (FIN-005); reopen the month to change them.
  await assertPeriodOpen(line.tenantId, fromDbDate(line.valueDate));
  try {
    const res = await prisma.bankStatementLine.updateMany({ where: { id: line.id, tenantId: line.tenantId, status: "UNMATCHED" }, data: { ...data, matchedAt: new Date() } });
    if (res.count === 0) throw new DomainError(409, "line_already_matched", "Someone else has just matched this line.");
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") throw new DomainError(409, "line_already_matched", "That item is already matched to another statement line.");
    throw e;
  }
}

async function release(line: LineRow) {
  await prisma.bankStatementLine.update({ where: { id: line.id }, data: { ...CLEARED } });
}

/** Apply one suggestion to a line, with its side effect (confirm the lodgement, record the client payment). */
async function applySuggestion(actor: TenantActor, line: LineRow, s: MatchSuggestion, note: string | null) {
  const amount = n(line.amount);
  const valueDate = fromDbDate(line.valueDate);
  if (s.kind === "CLIENT_PAYMENT") {
    if (!hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)) throw new DomainError(403, "forbidden", "You need client rights to record a client payment.");
    const detail = (s.detail ?? {}) as { clientId?: string; invoiceId?: string };
    const reference = `STMT-${line.id}`;
    await claim(line, {
      status: "MATCHED", matchKind: "CLIENT_PAYMENT", matchTargetType: "ClientPayment", matchTargetId: reference, matchConfidence: s.confidence, matchedById: actor.userId, note,
      matchDetail: { label: s.label, clientId: detail.clientId, invoiceId: detail.invoiceId ?? null, reference, reasons: s.reasons },
    });
    try {
      await recordClientPayment({
        tenantId: actor.tenantId, clientId: detail.clientId!, amount,
        purpose: detail.invoiceId ? "INVOICE_PAYMENT" : "DEBT_SETTLEMENT", method: "TRANSFER", reference, invoiceId: detail.invoiceId ?? null,
        note: `bank transfer on ${valueDate}`,
      });
    } catch (e) {
      // A retry after the payment went through: keep the match.
      if (e instanceof DomainError && e.code === "payment_already_recorded") return;
      await release(line);
      throw e;
    }
    return;
  }

  await claim(line, {
    status: "MATCHED", matchKind: s.kind, matchTargetType: s.targetType, matchTargetId: s.targetId, matchConfidence: s.confidence, matchedById: actor.userId, note,
    matchDetail: { label: s.label, reasons: s.reasons, difference: s.difference, ...(s.detail ?? {}) },
  });
  // FIN-007/FIN-008: the bank credit clears POS receivable; the acquirer's cut goes to card charges.
  if (s.kind === "POS_SETTLEMENT") await postPosSettlementQuietly(line.id);
  if (s.kind === "LODGEMENT" && (s.detail as { lodgementStatus?: string } | undefined)?.lodgementStatus !== "CONFIRMED") {
    try {
      await decideCash(actor, s.targetId, "confirm", note || `Matched to the bank statement line of ${valueDate}.`);
    } catch (e) {
      await release(line);
      throw e;
    }
  }
}

export async function matchLine(actor: TenantActor, lineId: string, input: { targetType: string; targetId: string; note?: string | null }) {
  const line = await loadOpenLine(actor, lineId);
  const date = fromDbDate(line.valueDate);
  const candidates = await gatherCandidates(actor.tenantId, line.bankAccountId, date, date);
  const c = candidates.find((x) => x.targetType === input.targetType && x.targetId === input.targetId);
  const s = c ? scoreCandidate({ amount: n(line.amount), valueDate: date, description: line.description, reference: line.reference }, c) : null;
  if (!s) throw new DomainError(409, "match_not_available", "That item no longer fits this line (already matched, changed or out of the date window). Refresh and pick again.");
  await applySuggestion(actor, line, s, input.note?.trim() || null);
  return { lineId: line.id, kind: s.kind, targetType: s.targetType, targetId: s.targetId };
}

/**
 * FIN-007: `explain` books the line as a category. BANK_CHARGE, INTEREST and
 * OWNER post a journal against the bank (see lib/ledger/bank-lines.ts);
 * OTHER (the default) is for things already in the books another way.
 */
export async function setLineAside(actor: TenantActor, lineId: string, action: "explain" | "ignore", note: string, category: BankLineCategory = "OTHER") {
  if (!note.trim()) throw new DomainError(400, "reason_required", action === "explain" ? "Say what this line is (bank charge, interest, owner transfer…)." : "Say why this line needs nothing.");
  const line = await loadOpenLine(actor, lineId);
  await claim(line, action === "explain"
    ? { status: "MATCHED", matchKind: "OTHER", matchedById: actor.userId, note: note.trim(), matchDetail: { label: note.trim(), category } }
    : { status: "IGNORED", matchedById: actor.userId, note: note.trim() });
  if (action === "explain" && category !== "OTHER") await postExplainedBankLineQuietly(line.id);
  return { lineId: line.id, category: action === "explain" ? category : null };
}

export async function unmatchLine(actor: TenantActor, lineId: string) {
  const line = await prisma.bankStatementLine.findFirst({ where: { id: lineId, tenantId: actor.tenantId } });
  if (!line) throw new DomainError(404, "not_found", "Statement line not found.");
  await bankAccountFor(actor, line.bankAccountId, true);
  if (line.status === "UNMATCHED") return { lineId: line.id, previous: null };
  if (line.matchKind === "CLIENT_PAYMENT") throw new DomainError(409, "match_locked", "This line recorded a client payment. Reverse the payment on the client's account; the line stays matched to it.");
  await assertPeriodOpen(line.tenantId, fromDbDate(line.valueDate));
  const res = await prisma.bankStatementLine.updateMany({ where: { id: line.id, status: line.status }, data: { ...CLEARED } });
  if (res.count === 0) throw new DomainError(409, "line_already_matched", "This line changed while you were looking. Refresh.");
  if (line.matchKind === "POS_SETTLEMENT") await postPosSettlementQuietly(line.id);
  if (line.matchKind === "OTHER") await postExplainedBankLineQuietly(line.id);
  return { lineId: line.id, previous: { status: line.status, kind: line.matchKind, targetType: line.matchTargetType, targetId: line.matchTargetId } };
}

/** Apply every confident, unambiguous suggestion on an account. Each line on its own; one failure doesn't stop the rest. */
export async function autoMatch(actor: TenantActor, bankAccountId: string) {
  const account = await bankAccountFor(actor, bankAccountId, true);
  const open = await prisma.bankStatementLine.findMany({ where: { tenantId: actor.tenantId, bankAccountId: account.id, status: "UNMATCHED", amount: { not: 0 } }, orderBy: { valueDate: "asc" }, take: 1000 });
  if (!open.length) return { matched: 0, failed: [] as { lineId: string; reason: string }[] };
  const dates = open.map((l) => fromDbDate(l.valueDate)).sort();
  const candidates = await gatherCandidates(actor.tenantId, account.id, dates[0], dates[dates.length - 1]);
  const picks = confidentMatches(open.map((l) => ({ id: l.id, amount: n(l.amount), valueDate: fromDbDate(l.valueDate), description: l.description, reference: l.reference })), candidates, (await getComplianceSettings()).bankMatchThreshold);
  let matched = 0;
  const failed: { lineId: string; reason: string }[] = [];
  const canClients = hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key);
  for (const line of open) {
    const s = picks.get(line.id);
    if (!s) continue;
    if (s.kind === "CLIENT_PAYMENT" && !canClients) { failed.push({ lineId: line.id, reason: "Needs client rights to record the payment." }); continue; }
    try {
      await applySuggestion(actor, line, s, null);
      matched++;
    } catch (e) {
      failed.push({ lineId: line.id, reason: e instanceof Error ? e.message : "Failed." });
    }
  }
  return { matched, failed };
}

/** Business date helper for callers that only have "now". */
export async function todayFor(tenantId: string): Promise<BusinessDate> {
  const policy = await getTenantPolicy(tenantId);
  return businessDateOf(new Date(), policy.timezone);
}
