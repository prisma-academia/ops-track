import { z } from "zod";
import { DomainError } from "@/lib/api/domain-error";
import { csvLine } from "@/lib/format/csv";
import { inTenantTransaction, staffReceivablesRepo, type TenantScope } from "@/lib/db/repositories";
import { addDays, businessDateOf, businessDayWindow, daysBetween, toDbDate, zBusinessDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { postEvent } from "@/lib/ledger/events";
import type { RuleOutput } from "@/lib/ledger/posting-rules";

/**
 * EXC-001 (US-4.4): staff receivables per attendant. "Day approval with Short
 * → exception → resolution STAFF_RECEIVABLE posts a receivable to the named
 * staff." The day's approval already booked the whole shortage to 1210 (staff
 * receivables, D-61), so resolving as STAFF_RECEIVABLE posts no journal; it
 * names who owes it and how much, and the register below adds those up per
 * person. Verifying the resolution (someone else, SoD) confirms the charge.
 *
 * Defaults, so the resolver rarely types anything:
 *   station-day cash gap  (sourceKey day:<id>:cash)      amount = the day's shortage
 *   shift handover        (sourceKey shift-handover:<id>) amount = the shortage,
 *                                                         staff = the outgoing supervisor
 */

const DAY_CASH_KEY = /^day:([^:]+):cash$/;
const HANDOVER_KEY = /^shift-handover:(.+)$/;
const r2 = (v: number) => Math.round(v * 100) / 100;

export type StaffChargeSuggestion = { amount: number | null; staffId: string | null };

/** What the exception's source says the shortage was, and (for a handover) who handed over. */
export async function suggestStaffCharge(scope: TenantScope, sourceKey: string | null): Promise<StaffChargeSuggestion> {
  const repo = staffReceivablesRepo(scope);
  const day = sourceKey ? DAY_CASH_KEY.exec(sourceKey) : null;
  if (day) {
    const row = await repo.daySummary(day[1]);
    const shortOver = Number((row?.summary as { tenders?: { shortOver?: number } } | null)?.tenders?.shortOver ?? 0);
    return { amount: shortOver < 0 ? r2(Math.abs(shortOver)) : null, staffId: null };
  }
  const handover = sourceKey ? HANDOVER_KEY.exec(sourceKey) : null;
  if (handover) {
    const row = await repo.handover(handover[1]);
    const diff = row ? Number(row.difference) : 0;
    return { amount: diff < 0 ? r2(Math.abs(diff)) : null, staffId: row?.fromUserId ?? null };
  }
  return { amount: null, staffId: null };
}

/**
 * The charge a STAFF_RECEIVABLE resolution records: the named staff member
 * (or the suggested one) and the amount (or the source's shortage). Refused
 * when nobody can be named or no amount is known.
 */
export async function resolveStaffCharge(
  scope: TenantScope,
  ticket: { sourceKey: string | null },
  input: { chargedToId?: string | null; chargedAmount?: number | null },
): Promise<{ chargedToId: string; chargedAmount: number }> {
  const suggestion = await suggestStaffCharge(scope, ticket.sourceKey);
  const staffId = input.chargedToId || suggestion.staffId;
  if (!staffId) throw new DomainError(400, "staff_charge_required", "Choose the staff member who owes this shortage.");
  const user = await staffReceivablesRepo(scope).activeUser(staffId);
  if (!user) throw new DomainError(404, "not_found", "That staff member isn't an active member of this workspace.");
  const amount = input.chargedAmount ?? suggestion.amount;
  if (amount == null || !(amount > 0)) throw new DomainError(400, "staff_charge_required", "Enter the amount the staff member owes.");
  return { chargedToId: user.id, chargedAmount: r2(amount) };
}

export const MAX_REGISTER_DAYS = 366;

export const StaffReceivablesQuery = z.object({
  from: zBusinessDate().optional(),
  to: zBusinessDate().optional(),
  stationId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  format: z.enum(["json", "csv"]).optional(),
});

export type StaffReceivableItem = {
  ticketId: string;
  title: string;
  station: { id: string; name: string };
  amount: number;
  /** Verified (CLOSED) or still awaiting verification (RESOLVED). */
  verified: boolean;
  resolvedAt: string | null;
};

export type StaffRepaymentItem = {
  id: string;
  amount: number;
  paidOn: string;
  method: "CASH" | "PAYROLL_DEDUCTION";
  note: string | null;
  station: { id: string; name: string } | null;
  posted: boolean;
};

export type StaffReceivableLine = {
  user: { id: string; name: string; active: boolean };
  verified: number;
  pending: number;
  total: number;
  count: number;
  items: StaffReceivableItem[];
  /** R2-2: repaid in the period, and the repayments behind it. */
  repaid: number;
  repayments: StaffRepaymentItem[];
  /** R2-2: still owed, all time (everything charged minus everything repaid), whatever the period. */
  outstanding: number;
};

type RepaymentRow = {
  id: string;
  amount: unknown;
  paidOn: Date;
  method: "CASH" | "PAYROLL_DEDUCTION";
  note: string | null;
  journalId: string | null;
  station: { id: string; name: string } | null;
  user: { id: string; firstName: string | null; lastName: string | null; email: string; status: string };
};

const personName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;

/** Pure: group charged shortages per staff member, largest balance first. */
export function buildStaffReceivables(
  rows: { id: string; title: string; status: string; chargedAmount: unknown; resolvedAt: Date | null; station: { id: string; name: string }; chargedTo: { id: string; firstName: string | null; lastName: string | null; email: string; status: string } | null }[],
  repaymentRows: RepaymentRow[] = [],
  /** All-time owed per person (charged minus repaid); missing people default to 0. */
  outstanding: ReadonlyMap<string, number> = new Map(),
): { lines: StaffReceivableLine[]; totals: { verified: number; pending: number; total: number; count: number; repaid: number; outstanding: number } } {
  const byUser = new Map<string, StaffReceivableLine>();
  const lineFor = (u: { id: string; firstName: string | null; lastName: string | null; email: string; status: string }) =>
    byUser.get(u.id) ?? {
      user: { id: u.id, name: personName(u), active: u.status === "ACTIVE" },
      verified: 0,
      pending: 0,
      total: 0,
      count: 0,
      items: [],
      repaid: 0,
      repayments: [],
      outstanding: r2(outstanding.get(u.id) ?? 0),
    };
  for (const r of rows) {
    if (!r.chargedTo) continue;
    const amount = r2(Number(r.chargedAmount ?? 0));
    const verified = r.status === "CLOSED";
    const u = r.chargedTo;
    const line = lineFor(u);
    if (verified) line.verified = r2(line.verified + amount);
    else line.pending = r2(line.pending + amount);
    line.total = r2(line.total + amount);
    line.count += 1;
    line.items.push({ ticketId: r.id, title: r.title, station: r.station, amount, verified, resolvedAt: r.resolvedAt?.toISOString() ?? null });
    byUser.set(u.id, line);
  }
  for (const p of repaymentRows) {
    const line = lineFor(p.user);
    const amount = r2(Number(p.amount ?? 0));
    line.repaid = r2(line.repaid + amount);
    line.repayments.push({ id: p.id, amount, paidOn: p.paidOn.toISOString().slice(0, 10), method: p.method, note: p.note, station: p.station, posted: !!p.journalId });
    byUser.set(p.user.id, line);
  }
  const lines = [...byUser.values()].sort((a, b) => b.outstanding - a.outstanding || b.total - a.total || a.user.name.localeCompare(b.user.name));
  const totals = lines.reduce(
    (t, l) => ({
      verified: r2(t.verified + l.verified),
      pending: r2(t.pending + l.pending),
      total: r2(t.total + l.total),
      count: t.count + l.count,
      repaid: r2(t.repaid + l.repaid),
      outstanding: r2(t.outstanding + l.outstanding),
    }),
    { verified: 0, pending: 0, total: 0, count: 0, repaid: 0, outstanding: 0 },
  );
  return { lines, totals };
}

/**
 * The register for a period (by resolution date, default the last 90 days),
 * one station or the stations of the organisation in scope.
 */
export async function staffReceivables(
  scope: TenantScope,
  input: { from?: BusinessDate; to?: BusinessDate; stationId?: string | null; userId?: string | null; orgId?: string | null; now?: Date },
) {
  const policy = await getTenantPolicy(scope.tenantId);
  const today = businessDateOf(input.now ?? new Date(), policy.timezone);
  const to = input.to ?? today;
  const from = input.from ?? addDays(to, -89);
  if (daysBetween(from, to) < 0) throw new DomainError(400, "validation_error", "The start date must be on or before the end date.");
  if (daysBetween(from, to) >= MAX_REGISTER_DAYS) throw new DomainError(400, "validation_error", `Choose at most ${MAX_REGISTER_DAYS} days.`);

  const repo = staffReceivablesRepo(scope);
  const stations = await repo.stations({ orgId: input.orgId, stationId: input.stationId });
  if (input.stationId && !stations.length) throw new DomainError(404, "not_found", "Station not found.");
  const rows = stations.length
    ? await repo.charged({
        from: businessDayWindow(from, policy.timezone).start,
        to: businessDayWindow(to, policy.timezone).end,
        stationIds: stations.map((s) => s.id),
        userId: input.userId ?? null,
      })
    : [];
  // R2-2: repayments in the period by the people in view (charged at these stations, or one person).
  const chargedIds = [...new Set(rows.map((r) => r.chargedTo?.id).filter((id): id is string => !!id))];
  const repayRows = await repo.repayments({ from: toDbDate(from), to: toDbDate(to), userIds: input.userId ? [input.userId] : input.stationId || input.orgId ? chargedIds : null });
  const people = [...new Set([...chargedIds, ...repayRows.map((p) => p.userId)])];
  const balances = await outstandingFor(scope, people);
  return { from, to, stations, ...buildStaffReceivables(rows, repayRows, balances) };
}

/** R2-2: all-time owed per person: everything charged to them (resolved or verified) minus everything repaid. */
export async function outstandingFor(scope: TenantScope, userIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!userIds.length) return out;
  const repo = staffReceivablesRepo(scope);
  const [charged, repaid] = await Promise.all([repo.chargedTotals(userIds), repo.repaidTotals(userIds)]);
  for (const c of charged) if (c.chargedToId) out.set(c.chargedToId, r2(Number(c._sum.chargedAmount ?? 0)));
  for (const p of repaid) out.set(p.userId, r2((out.get(p.userId) ?? 0) - Number(p._sum.amount ?? 0)));
  return out;
}

// ── R2-2: repayments ────────────────────────────────────────────────────────

export const StaffRepaymentInput = z.object({
  userId: z.string().min(1),
  amount: z.coerce.number().positive().max(1_000_000_000),
  paidOn: zBusinessDate(),
  method: z.enum(["CASH", "PAYROLL_DEDUCTION"]),
  /** The station whose cash took the money; required for CASH. */
  stationId: z.string().min(1).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});
export type StaffRepaymentInputT = z.infer<typeof StaffRepaymentInput>;

/** Pure: cash paid back goes into the station's cash and clears staff receivables. Dr 1000 / Cr 1210. */
export function staffRepaidInCash(i: { stationId: string; amount: number; who: string }): RuleOutput {
  const v = r2(i.amount).toFixed(2);
  return {
    sourceType: "StaffRepayment",
    description: `Cash shortage repaid by ${i.who}`,
    lines: [
      { code: "1000", debit: v, stationId: i.stationId, memo: `Repaid by ${i.who}` },
      { code: "1210", credit: v, stationId: i.stationId, memo: "Staff receivable cleared" },
    ],
  };
}

/**
 * Record money a staff member paid back against shortages charged to them.
 * It can't be more than they still owe, nor dated in the future. CASH needs
 * the station that took the cash and posts Dr 1000 / Cr 1210 in the same
 * transaction (idempotent per repayment); PAYROLL_DEDUCTION posts nothing here
 * (the pay run books it). The route audits it.
 */
export async function recordStaffRepayment(actor: { tenantId: string; userId: string }, input: StaffRepaymentInputT, now = new Date()) {
  const policy = await getTenantPolicy(actor.tenantId);
  const today = businessDateOf(now, policy.timezone);
  if (daysBetween(input.paidOn, today) < 0) throw new DomainError(400, "validation_error", "The repayment date can't be in the future.");
  if (input.method === "CASH" && !input.stationId) throw new DomainError(400, "validation_error", "Choose the station whose cash took the repayment.");
  const amount = r2(input.amount);

  return inTenantTransaction(async (scope) => {
    const repo = staffReceivablesRepo(scope);
    const person = await repo.member(input.userId);
    if (!person) throw new DomainError(404, "not_found", "That staff member isn't in this workspace.");
    const station = input.stationId ? await repo.station(input.stationId) : null;
    if (input.stationId && !station) throw new DomainError(404, "not_found", "Station not found.");
    const owes = (await outstandingFor(scope, [person.id])).get(person.id) ?? 0;
    if (amount > owes + 0.004) {
      throw new DomainError(409, "staff_repayment_exceeds_balance", owes > 0 ? `${personName(person)} owes ${owes.toFixed(2)}; the repayment can't be more than that.` : `${personName(person)} owes nothing for cash shortages.`);
    }
    const row = await repo.createRepayment({
      userId: person.id,
      stationId: station?.id ?? null,
      amount: amount.toFixed(2),
      paidOn: toDbDate(input.paidOn),
      method: input.method,
      note: input.note?.trim() || null,
      recordedById: actor.userId,
    });
    let journalId: string | null = null;
    if (input.method === "CASH" && station) {
      const posted = await postEvent(staffRepaidInCash({ stationId: station.id, amount, who: personName(person) }), {
        tenantId: actor.tenantId,
        businessDate: input.paidOn,
        idempotencyKey: `staff-repayment:${row.id}`,
        sourceId: row.id,
        createdById: actor.userId,
      }, scope.db);
      if (posted) {
        journalId = posted.id;
        await repo.setRepaymentJournal(row.id, posted.id);
      }
    }
    return {
      id: row.id,
      user: { id: person.id, name: personName(person) },
      amount,
      paidOn: input.paidOn,
      method: input.method,
      station,
      note: row.note,
      journalId,
      outstanding: r2(owes - amount),
    };
  });
}

/** The register as CSV, one row per charged shortage. */
export function staffReceivablesCsv(lines: StaffReceivableLine[]): string {
  let out = csvLine(["Staff member", "Station", "Exception", "Amount (NGN)", "Status", "Resolved at"]);
  for (const l of lines) {
    for (const i of l.items) {
      out += csvLine([l.user.name, i.station.name, i.title, i.amount.toFixed(2), i.verified ? "Verified" : "Awaiting verification", i.resolvedAt ?? ""]);
    }
    // R2-2: repayments as negative rows, so the column sums to what is still owed for the period.
    for (const p of l.repayments) {
      out += csvLine([l.user.name, p.station?.name ?? "", p.method === "CASH" ? "Repayment (cash)" : "Repayment (payroll deduction)", (-p.amount).toFixed(2), "Repaid", p.paidOn]);
    }
  }
  return out;
}
