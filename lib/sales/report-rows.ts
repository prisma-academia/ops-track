import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import type { ReportRange } from "@/lib/reports/date-range";

const include = {
  station: { select: { id: true, name: true, code: true } },
  dippingClosing: {
    include: { session: { include: { closings: { orderBy: { recordedAt: "asc" } } } } },
  },
  recordedBy: { select: { id: true, email: true, firstName: true, lastName: true } },
  approvedBy: { select: { id: true, email: true, firstName: true, lastName: true } },
  payments: { select: { amount: true, method: true, status: true } },
} satisfies Prisma.SalesLogInclude;

/**
 * PERF-001 (H-1): sales logs for a calendar-day range, newest first, at most
 * `cap` rows (index sales_logs(tenantId, logDate)). Debt repayments recorded
 * after the range are added for the sales inside it, so outstanding balances
 * stay right. `scope` must include the tenant (and organisation) filter.
 */
export async function loadSalesReportRows(scope: Prisma.SalesLogWhereInput, range: Pick<ReportRange, "fromDate" | "toExclusive">, cap: number) {
  const inRange = await prisma.salesLog.findMany({
    where: { AND: [scope, { logDate: { gte: range.fromDate, lt: range.toExclusive } }] },
    orderBy: [{ logDate: "desc" }, { createdAt: "desc" }],
    take: cap + 1,
    include,
  });
  const truncated = inRange.length > cap;
  const rows = truncated ? inRange.slice(0, cap) : inRange;
  const parentIds = rows.filter((r) => !r.isDebtRepayment).map((r) => r.id);
  const laterRepayments = parentIds.length
    ? await prisma.salesLog.findMany({
        where: { AND: [scope, { isDebtRepayment: true, parentdeliveryId: { in: parentIds }, logDate: { gte: range.toExclusive } }] },
        orderBy: { logDate: "asc" },
        include,
      })
    : [];
  return { rows: [...rows, ...laterRepayments], truncated };
}
