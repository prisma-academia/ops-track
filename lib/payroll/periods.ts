import type { PayrollSettings } from "@/lib/payroll/settings";

export type PayrollExpenseSlice = {
  id: string;
  stationId: string | null;
  payeeUserId: string | null;
  amount: unknown;
  status: string;
  createdAt: Date;
};

export type StationStaffSlice = {
  id: string;
  name: string;
  code: string;
  staff: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
  }[];
};

export type PayrollPeriodStaffRow = {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  stationId: string;
  stationName: string;
  stationCode: string;
  expenseId?: string;
  amount: number;
  status: "PENDING" | "APPROVED" | "REJECTED" | "NOT_RECORDED";
};

export type PayrollPeriodRow = {
  id: string;
  kind: "UPCOMING" | "RECENT";
  label: string;
  payDate: string;
  daysUntil: number | null;
  staffTotal: number;
  paidCount: number;
  pendingCount: number;
  notRecordedCount: number;
  totalDisbursed: number;
  staff: PayrollPeriodStaffRow[];
};

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function addDays(d: Date, days: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

function addMonths(d: Date, months: number) {
  const x = new Date(d);
  x.setMonth(x.getMonth() + months);
  return x;
}

function monthlyPayDate(year: number, month: number, day: number) {
  return startOfDay(new Date(year, month, day));
}

function periodBoundsMonthly(payDate: Date) {
  const end = addDays(payDate, 1);
  const start = addMonths(payDate, -1);
  return { start, end };
}

function daysUntil(from: Date, to: Date) {
  const ms = startOfDay(to).getTime() - startOfDay(from).getTime();
  return Math.round(ms / (24 * 60 * 60 * 1000));
}

function eligibleStaff(
  stations: StationStaffSlice[],
  settings: PayrollSettings,
): Omit<PayrollPeriodStaffRow, "expenseId" | "amount" | "status">[] {
  const rows: Omit<PayrollPeriodStaffRow, "expenseId" | "amount" | "status">[] = [];
  const seen = new Set<string>();

  for (const station of stations) {
    for (const user of station.staff) {
      if (seen.has(user.id)) continue;
      if (settings.who === "SELECTED_USERS" && !settings.includedUserIds.includes(user.id)) {
        continue;
      }
      seen.add(user.id);
      rows.push({
        userId: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        stationId: station.id,
        stationName: station.name,
        stationCode: station.code,
      });
    }
  }

  return rows.sort((a, b) => a.stationName.localeCompare(b.stationName));
}

function attachExpenses(
  base: Omit<PayrollPeriodStaffRow, "expenseId" | "amount" | "status">[],
  expenses: PayrollExpenseSlice[],
  periodStart: Date,
  periodEnd: Date,
): PayrollPeriodStaffRow[] {
  const inPeriod = expenses.filter((e) => {
    if (!e.payeeUserId) return false;
    const t = e.createdAt.getTime();
    return t >= periodStart.getTime() && t < periodEnd.getTime();
  });

  const byPayee = new Map<string, PayrollExpenseSlice>();
  for (const e of inPeriod) {
    const existing = byPayee.get(e.payeeUserId!);
    if (!existing || e.createdAt > existing.createdAt) {
      byPayee.set(e.payeeUserId!, e);
    }
  }

  return base.map((s) => {
    const exp = byPayee.get(s.userId);
    if (!exp) {
      return { ...s, amount: 0, status: "NOT_RECORDED" as const };
    }
    const st = (exp.status || "PENDING").toUpperCase();
    const status =
      st === "APPROVED"
        ? ("APPROVED" as const)
        : st === "REJECTED"
          ? ("REJECTED" as const)
          : ("PENDING" as const);
    return {
      ...s,
      expenseId: exp.id,
      amount: Number(exp.amount || 0),
      status,
    };
  });
}

function summarizeStaff(staff: PayrollPeriodStaffRow[]) {
  let paidCount = 0;
  let pendingCount = 0;
  let notRecordedCount = 0;
  let totalDisbursed = 0;
  for (const s of staff) {
    if (s.status === "APPROVED") {
      paidCount++;
      totalDisbursed += s.amount;
    } else if (s.status === "PENDING") pendingCount++;
    else if (s.status === "NOT_RECORDED") notRecordedCount++;
  }
  return { paidCount, pendingCount, notRecordedCount, totalDisbursed };
}

export function buildPayrollPeriods(params: {
  settings: PayrollSettings;
  stations: StationStaffSlice[];
  expenses: PayrollExpenseSlice[];
  recentCount?: number;
  now?: Date;
}): PayrollPeriodRow[] {
  const now = params.now ?? new Date();
  const today = startOfDay(now);
  const baseStaff = eligibleStaff(params.stations, params.settings);
  const periods: PayrollPeriodRow[] = [];

  if (params.settings.frequency !== "MONTHLY") {
    // Monthly is the primary schedule; others fall back to monthly windows for now.
  }

  const upcomingPayDate = (() => {
    let candidate = monthlyPayDate(today.getFullYear(), today.getMonth(), params.settings.payDayOfMonth);
    if (candidate.getTime() < today.getTime()) {
      candidate = monthlyPayDate(today.getFullYear(), today.getMonth() + 1, params.settings.payDayOfMonth);
    }
    return candidate;
  })();

  const upcomingBounds = periodBoundsMonthly(upcomingPayDate);
  const upcomingStaff = attachExpenses(
    baseStaff,
    params.expenses,
    upcomingBounds.start,
    upcomingBounds.end,
  );
  const upcomingSummary = summarizeStaff(upcomingStaff);
  const upcomingDays = daysUntil(today, upcomingPayDate);

  periods.push({
    id: `upcoming-${upcomingPayDate.toISOString().slice(0, 10)}`,
    kind: "UPCOMING",
    label: upcomingPayDate.toLocaleString("en-NG", { month: "long", year: "numeric" }),
    payDate: upcomingPayDate.toISOString(),
    daysUntil: upcomingDays,
    staffTotal: upcomingStaff.length,
    ...upcomingSummary,
    staff: upcomingStaff,
  });

  const recentCount = params.recentCount ?? 6;
  for (let i = 0; i < recentCount; i++) {
    const payDate = monthlyPayDate(
      upcomingPayDate.getFullYear(),
      upcomingPayDate.getMonth() - 1 - i,
      params.settings.payDayOfMonth,
    );
    const { start, end } = periodBoundsMonthly(payDate);
    const staff = attachExpenses(baseStaff, params.expenses, start, end);
    const summary = summarizeStaff(staff);
    if (summary.paidCount === 0 && summary.pendingCount === 0 && i > 1) {
      continue;
    }
    periods.push({
      id: `period-${payDate.toISOString().slice(0, 10)}`,
      kind: "RECENT",
      label: payDate.toLocaleString("en-NG", { month: "long", year: "numeric" }),
      payDate: payDate.toISOString(),
      daysUntil: null,
      staffTotal: staff.length,
      ...summary,
      staff,
    });
  }

  return periods;
}