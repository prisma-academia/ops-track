import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { koboJson, ZERO } from "./money";

/**
 * BIL-015: Yusr settlement statements (todov1/23 §3.5, `settlement.completed`).
 *
 * The event is stored like every other Yusr event (webhook_events, deduped on
 * event id) and processed by processYusrEvent, which calls
 * recordSettlementTx. Each line of the statement is matched to our payment
 * attempt (provider transaction id, then reference):
 *
 *   MATCHED          the attempt exists, is not reversed, and the line amount
 *                    equals what we recorded as received
 *   UNKNOWN          no attempt of ours (the platform account should only
 *                    settle our own invoices and top-ups)
 *   AMOUNT_MISMATCH  the line amount differs from what we recorded
 *   REVERSED         we recorded the payment as reversed, yet it settled
 *   NET_MISMATCH     amount − fee ≠ net on the line itself
 *
 * The statement is MATCHED when every line matched and the totals add up
 * (Σ amount = gross, Σ fee = fee, Σ net = net, gross − fee = net); otherwise
 * NEEDS_REVIEW, and staff mark it REVIEWED with a note (Billing → Settlements).
 * Idempotent: a statement id is recorded once; a re-delivered event is a no-op.
 *
 * Yusr amounts are integers in kobo. The parser accepts the obvious field
 * spellings because the settlement payload is not pinned in our docs yet.
 */

export type SettlementLineInput = { providerTxnId: string | null; reference: string | null; amountKobo: bigint; feeKobo: bigint; netKobo: bigint };
export type ParsedSettlement = {
  id: string;
  currency: string;
  grossKobo: bigint | null;
  feeKobo: bigint | null;
  netKobo: bigint | null;
  settledAt: Date | null;
  settlementAccount: string | null;
  lines: SettlementLineInput[];
};

export const SETTLEMENT_STATUSES = ["MATCHED", "NEEDS_REVIEW", "REVIEWED"] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];
export type LineResult = "MATCHED" | "UNKNOWN" | "AMOUNT_MISMATCH" | "REVERSED" | "NET_MISMATCH";

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null;
}

/** An integer amount in kobo, or null when absent / not a number. */
function kobo(v: unknown): bigint | null {
  if (typeof v === "number" && Number.isFinite(v)) return BigInt(Math.trunc(v));
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return BigInt(v.trim());
  return null;
}

function first(o: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

function date(v: unknown): Date | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Tolerant parse of `data.settlement`; null when there is no usable id. */
export function parseSettlement(raw: unknown): ParsedSettlement | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const id = str(s.id);
  if (!id) return null;
  const items = first(s, ["transactions", "items", "lines", "entries"]);
  const lines: SettlementLineInput[] = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== "object") continue;
    const l = it as Record<string, unknown>;
    const nested = l.transaction && typeof l.transaction === "object" ? (l.transaction as Record<string, unknown>) : null;
    const providerTxnId = str(first(l, ["transaction_id", "transaction"])) ?? (nested ? str(nested.id) : null) ?? str(l.id);
    const reference = str(l.reference) ?? (nested ? str(nested.reference) : null);
    const amount = kobo(first(l, ["amount", "amount_received", "gross_amount"])) ?? (nested ? kobo(nested.amount_received) : null) ?? ZERO;
    const fee = kobo(first(l, ["fee", "fees"])) ?? ZERO;
    const net = kobo(first(l, ["net_amount", "net"])) ?? amount - fee;
    lines.push({ providerTxnId: providerTxnId && providerTxnId !== id ? providerTxnId : null, reference, amountKobo: amount, feeKobo: fee, netKobo: net });
  }
  return {
    id,
    currency: str(s.currency) ?? "NGN",
    grossKobo: kobo(first(s, ["gross_amount", "amount", "total_amount"])),
    feeKobo: kobo(first(s, ["fee", "fees", "total_fees"])),
    netKobo: kobo(first(s, ["net_amount", "net", "amount_settled"])),
    settledAt: date(first(s, ["settled_at", "completed_at", "created_at"])),
    settlementAccount: str(s.settlement_account),
    lines,
  };
}

type AttemptRef = { id: string; tenantId: string; invoiceId: string | null; status: string; amountReceivedKobo: bigint };

/** One line against the attempt we hold for it (pure). */
export function matchLine(line: SettlementLineInput, attempt: AttemptRef | null): { result: LineResult; note: string | null } {
  if (line.amountKobo - line.feeKobo !== line.netKobo) return { result: "NET_MISMATCH", note: `amount − fee = ${line.amountKobo - line.feeKobo}, statement says ${line.netKobo}` };
  if (!attempt) return { result: "UNKNOWN", note: "No payment of ours with this transaction id or reference" };
  if (attempt.status === "REVERSED") return { result: "REVERSED", note: "We recorded this payment as reversed" };
  if (attempt.amountReceivedKobo !== line.amountKobo) return { result: "AMOUNT_MISMATCH", note: `We recorded ${attempt.amountReceivedKobo} kobo received` };
  return { result: "MATCHED", note: null };
}

/** Statement-level checks (pure): totals that do not add up. */
export function statementProblems(p: ParsedSettlement, expectedCurrency = "NGN"): string[] {
  const out: string[] = [];
  if (p.currency !== expectedCurrency) out.push(`Currency ${p.currency}`);
  if (!p.lines.length) out.push("The statement lists no transactions");
  const sum = (f: (l: SettlementLineInput) => bigint) => p.lines.reduce((a, l) => a + f(l), ZERO);
  if (p.lines.length) {
    if (p.grossKobo !== null && sum((l) => l.amountKobo) !== p.grossKobo) out.push("Lines do not add up to the gross amount");
    if (p.feeKobo !== null && sum((l) => l.feeKobo) !== p.feeKobo) out.push("Line fees do not add up to the fee total");
    if (p.netKobo !== null && sum((l) => l.netKobo) !== p.netKobo) out.push("Line net amounts do not add up to the amount settled");
  }
  if (p.grossKobo !== null && p.feeKobo !== null && p.netKobo !== null && p.grossKobo - p.feeKobo !== p.netKobo) out.push("Gross − fees ≠ amount settled");
  return out;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Store and reconcile one statement inside the event's transaction. */
export async function recordSettlementTx(tx: Tx, input: { settlement: ParsedSettlement; mode: string | null; webhookEventId: string; payload: unknown }) {
  const p = input.settlement;
  const existing = await tx.billingSettlement.findUnique({ where: { providerSettlementId: p.id }, select: { id: true, status: true } });
  if (existing) return { id: existing.id, status: existing.status, duplicate: true };

  const txnIds = p.lines.map((l) => l.providerTxnId).filter((x): x is string => !!x);
  const refs = p.lines.map((l) => l.reference).filter((x): x is string => !!x);
  const attempts = txnIds.length || refs.length
    ? await tx.billingPaymentAttempt.findMany({
        where: { OR: [...(txnIds.length ? [{ providerTxnId: { in: txnIds } }] : []), ...(refs.length ? [{ reference: { in: refs } }] : [])] },
        select: { id: true, tenantId: true, invoiceId: true, status: true, amountReceivedKobo: true, providerTxnId: true, reference: true },
      })
    : [];
  const byTxn = new Map(attempts.filter((a) => a.providerTxnId).map((a) => [a.providerTxnId!, a]));
  const byRef = new Map(attempts.map((a) => [a.reference, a]));

  let matched = 0;
  let expected = ZERO;
  const lines = p.lines.map((l) => {
    const attempt = (l.providerTxnId ? byTxn.get(l.providerTxnId) : undefined) ?? (l.reference ? byRef.get(l.reference) : undefined) ?? null;
    const m = matchLine(l, attempt);
    if (m.result === "MATCHED") matched++;
    if (attempt && attempt.status !== "REVERSED") expected += attempt.amountReceivedKobo;
    return { ...l, attemptId: attempt?.id ?? null, invoiceId: attempt?.invoiceId ?? null, tenantId: attempt?.tenantId ?? null, result: m.result, note: m.note };
  });
  const problems = statementProblems(p);
  const problemCount = lines.length - matched;
  const status: SettlementStatus = problems.length === 0 && problemCount === 0 ? "MATCHED" : "NEEDS_REVIEW";
  const sum = (f: (l: SettlementLineInput) => bigint) => p.lines.reduce((a, l) => a + f(l), ZERO);

  const row = await tx.billingSettlement.create({
    data: {
      providerSettlementId: p.id,
      mode: input.mode ?? "test",
      status,
      currency: p.currency,
      grossKobo: p.grossKobo ?? sum((l) => l.amountKobo),
      feeKobo: p.feeKobo ?? sum((l) => l.feeKobo),
      netKobo: p.netKobo ?? sum((l) => l.netKobo),
      expectedGrossKobo: expected,
      lineCount: lines.length,
      matchedCount: matched,
      problemCount,
      problems,
      settlementAccount: p.settlementAccount,
      settledAt: p.settledAt,
      webhookEventId: input.webhookEventId,
      payload: input.payload as Prisma.InputJsonValue,
      lines: { create: lines },
    },
    select: { id: true, status: true },
  });
  return { id: row.id, status: row.status, duplicate: false };
}

const PAGE = 50;

/** Console list, newest first (cursor = last id). */
export async function listSettlements(input: { status?: SettlementStatus; cursor?: string; limit?: number }) {
  const take = Math.min(Math.max(input.limit ?? PAGE, 1), 100);
  const rows = await prisma.billingSettlement.findMany({
    where: input.status ? { status: input.status } : {},
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    omit: { payload: true },
  });
  const more = rows.length > take;
  const page = more ? rows.slice(0, take) : rows;
  const totals = await prisma.billingSettlement.groupBy({ by: ["status"], _count: { _all: true } });
  return {
    settlements: page.map(settlementJson),
    counts: Object.fromEntries(totals.map((t) => [t.status, t._count._all])),
    nextCursor: more ? page[page.length - 1]!.id : null,
  };
}

function settlementJson(s: {
  id: string; providerSettlementId: string; mode: string; status: string; currency: string; grossKobo: bigint; feeKobo: bigint; netKobo: bigint; expectedGrossKobo: bigint;
  lineCount: number; matchedCount: number; problemCount: number; problems: string[]; settlementAccount: string | null; settledAt: Date | null; reviewedAt: Date | null; reviewNote: string | null; createdAt: Date;
}) {
  return {
    id: s.id,
    providerSettlementId: s.providerSettlementId,
    mode: s.mode,
    status: s.status,
    currency: s.currency,
    grossKobo: koboJson(s.grossKobo),
    feeKobo: koboJson(s.feeKobo),
    netKobo: koboJson(s.netKobo),
    expectedGrossKobo: koboJson(s.expectedGrossKobo),
    lineCount: s.lineCount,
    matchedCount: s.matchedCount,
    problemCount: s.problemCount,
    problems: s.problems,
    settlementAccount: s.settlementAccount,
    settledAt: s.settledAt?.toISOString() ?? null,
    reviewedAt: s.reviewedAt?.toISOString() ?? null,
    reviewNote: s.reviewNote,
    receivedAt: s.createdAt.toISOString(),
  };
}

/** One statement with its lines, the workspace and invoice each matched. */
export async function settlementDetail(id: string) {
  const s = await prisma.billingSettlement.findUnique({ where: { id }, include: { lines: { orderBy: [{ result: "asc" }, { id: "asc" }] } }, omit: { payload: true } });
  if (!s) throw new DomainError(404, "not_found", "Settlement not found.");
  const tenantIds = [...new Set(s.lines.map((l) => l.tenantId).filter((x): x is string => !!x))];
  const invoiceIds = [...new Set(s.lines.map((l) => l.invoiceId).filter((x): x is string => !!x))];
  const [tenants, invoices] = await Promise.all([
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } }) : [],
    invoiceIds.length ? prisma.billingInvoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, number: true } }) : [],
  ]);
  const tName = new Map(tenants.map((t) => [t.id, t.name]));
  const iNum = new Map(invoices.map((i) => [i.id, i.number]));
  return {
    ...settlementJson(s),
    lines: s.lines.map((l) => ({
      id: l.id,
      providerTxnId: l.providerTxnId,
      reference: l.reference,
      amountKobo: koboJson(l.amountKobo),
      feeKobo: koboJson(l.feeKobo),
      netKobo: koboJson(l.netKobo),
      result: l.result,
      note: l.note,
      tenant: l.tenantId ? { id: l.tenantId, name: tName.get(l.tenantId) ?? "Deleted workspace" } : null,
      invoice: l.invoiceId ? { id: l.invoiceId, number: iNum.get(l.invoiceId) ?? null } : null,
    })),
  };
}

/** Staff looked into a statement that needed review (note required). */
export async function reviewSettlement(id: string, actorId: string, note: string, now = new Date()) {
  const s = await prisma.billingSettlement.findUnique({ where: { id }, select: { status: true } });
  if (!s) throw new DomainError(404, "not_found", "Settlement not found.");
  if (s.status !== "NEEDS_REVIEW") throw new DomainError(409, "settlement_not_reviewable", "Only a statement that needs review can be marked reviewed.");
  await prisma.billingSettlement.update({ where: { id }, data: { status: "REVIEWED", reviewedAt: now, reviewedById: actorId, reviewNote: note.trim() } });
  return { before: { status: s.status }, after: { status: "REVIEWED" as const } };
}

export const SETTLEMENT_CSV_HEADER = [
  "Statement", "Mode", "Settled at", "Statement status", "Settlement account",
  "Provider transaction", "Reference", "Amount (NGN)", "Fee (NGN)", "Net (NGN)", "Result", "Note", "Workspace", "Invoice",
] as const;

const nairaCell = (k: bigint) => {
  const neg = k < ZERO;
  const a = neg ? -k : k;
  return `${neg ? "-" : ""}${a / BigInt(100)}.${(a % BigInt(100)).toString().padStart(2, "0")}`;
};

/**
 * BIL-015: settlement lines as CSV rows (one per line, statement fields
 * repeated), for finance to reconcile against the bank. Filters: settled (or
 * received) date range and statement status. Pulled 200 statements at a time.
 */
export async function* settlementCsvRows(input: { from?: Date; to?: Date; status?: SettlementStatus }): AsyncGenerator<unknown[]> {
  const where: Prisma.BillingSettlementWhereInput = {
    ...(input.status ? { status: input.status } : {}),
    ...(input.from || input.to ? { createdAt: { ...(input.from ? { gte: input.from } : {}), ...(input.to ? { lt: input.to } : {}) } } : {}),
  };
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.billingSettlement.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      omit: { payload: true },
      include: { lines: { orderBy: { id: "asc" } } },
    });
    if (!page.length) return;
    const tenantIds = [...new Set(page.flatMap((s) => s.lines.map((l) => l.tenantId)).filter((x): x is string => !!x))];
    const invoiceIds = [...new Set(page.flatMap((s) => s.lines.map((l) => l.invoiceId)).filter((x): x is string => !!x))];
    const [tenants, invoices] = await Promise.all([
      tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } }) : [],
      invoiceIds.length ? prisma.billingInvoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, number: true } }) : [],
    ]);
    const tName = new Map(tenants.map((t) => [t.id, t.name]));
    const iNum = new Map(invoices.map((i) => [i.id, i.number]));
    for (const s of page) {
      const head = [s.providerSettlementId, s.mode, (s.settledAt ?? s.createdAt).toISOString(), s.status, s.settlementAccount ?? ""];
      if (!s.lines.length) yield [...head, "", "", nairaCell(s.grossKobo), nairaCell(s.feeKobo), nairaCell(s.netKobo), "", s.problems.join("; "), "", ""];
      for (const l of s.lines) {
        yield [
          ...head,
          l.providerTxnId ?? "",
          l.reference ?? "",
          nairaCell(l.amountKobo),
          nairaCell(l.feeKobo),
          nairaCell(l.netKobo),
          l.result,
          l.note ?? "",
          l.tenantId ? (tName.get(l.tenantId) ?? "Deleted workspace") : "",
          l.invoiceId ? (iNum.get(l.invoiceId) ?? "") : "",
        ];
      }
    }
    cursor = page[page.length - 1]!.id;
  }
}
