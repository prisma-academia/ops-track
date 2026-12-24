import { z } from "zod";
import { DomainError } from "@/lib/api/domain-error";
import { csvLine } from "@/lib/format/csv";
import { staffReceivablesRepo, type TenantScope } from "@/lib/db/repositories";
import { addDays, businessDateOf, businessDayWindow, daysBetween, zBusinessDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";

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

export type StaffReceivableLine = {
  user: { id: string; name: string; active: boolean };
  verified: number;
  pending: number;
  total: number;
  count: number;
  items: StaffReceivableItem[];
};

/** Pure: group charged shortages per staff member, largest balance first. */
export function buildStaffReceivables(
  rows: { id: string; title: string; status: string; chargedAmount: unknown; resolvedAt: Date | null; station: { id: string; name: string }; chargedTo: { id: string; firstName: string | null; lastName: string | null; email: string; status: string } | null }[],
): { lines: StaffReceivableLine[]; totals: { verified: number; pending: number; total: number; count: number } } {
  const byUser = new Map<string, StaffReceivableLine>();
  for (const r of rows) {
    if (!r.chargedTo) continue;
    const amount = r2(Number(r.chargedAmount ?? 0));
    const verified = r.status === "CLOSED";
    const u = r.chargedTo;
    const line = byUser.get(u.id) ?? {
      user: { id: u.id, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email, active: u.status === "ACTIVE" },
      verified: 0,
      pending: 0,
      total: 0,
      count: 0,
      items: [],
    };
    if (verified) line.verified = r2(line.verified + amount);
    else line.pending = r2(line.pending + amount);
    line.total = r2(line.total + amount);
    line.count += 1;
    line.items.push({ ticketId: r.id, title: r.title, station: r.station, amount, verified, resolvedAt: r.resolvedAt?.toISOString() ?? null });
    byUser.set(u.id, line);
  }
  const lines = [...byUser.values()].sort((a, b) => b.total - a.total || a.user.name.localeCompare(b.user.name));
  const totals = lines.reduce(
    (t, l) => ({ verified: r2(t.verified + l.verified), pending: r2(t.pending + l.pending), total: r2(t.total + l.total), count: t.count + l.count }),
    { verified: 0, pending: 0, total: 0, count: 0 },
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
  return { from, to, stations, ...buildStaffReceivables(rows) };
}

/** The register as CSV, one row per charged shortage. */
export function staffReceivablesCsv(lines: StaffReceivableLine[]): string {
  let out = csvLine(["Staff member", "Station", "Exception", "Amount (NGN)", "Status", "Resolved at"]);
  for (const l of lines) {
    for (const i of l.items) {
      out += csvLine([l.user.name, i.station.name, i.title, i.amount.toFixed(2), i.verified ? "Verified" : "Awaiting verification", i.resolvedAt ?? ""]);
    }
  }
  return out;
}
