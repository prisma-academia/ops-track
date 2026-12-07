import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { PayrollManager } from "./payroll-manager";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { orgStationBankAccountWhere } from "@/lib/bank-accounts/queries";
import { buildPctStats } from "@/components/tables";
import { listPayrollDueThisMonth } from "@/lib/payroll/due-this-month";

export const metadata = { title: "Payroll" };

function param(searchParams: { [key: string]: string | string[] | undefined }, key: string) {
  const value = searchParams[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function fmtMoney(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default async function PayrollPage(props: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const actor = await requireTenantPage(PERMISSIONS.TENANT_EXPENSES_READ.key);

  const take = Math.max(1, parseInt(param(searchParams, "take") || "25", 10) || 25);
  const page = Math.max(1, parseInt(param(searchParams, "page") || "1", 10) || 1);
  const skip = (page - 1) * take;

  const activeOrgId = await resolveActiveOrgId(actor);
  const stationId = param(searchParams, "stationId");
  const statusParam = param(searchParams, "status");

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const payrollWhere: Record<string, unknown> = {
    tenantId: actor.tenantId,
    context: "STATION",
    category: "SALARY",
    ...(stationId ? { stationId } : {}),
    ...(statusParam && statusParam !== "ALL" ? { status: statusParam } : {}),
  };
  if (activeOrgId) {
    payrollWhere.station = { organizationId: activeOrgId };
  }

  const stationWhere: Record<string, unknown> = {
    tenantId: actor.tenantId,
    ...(activeOrgId ? { organizationId: activeOrgId } : {}),
  };

  const [
    totalCount,
    payrollRows,
    upcoming,
    recent,
    statusGroups,
    paidThisMonthAgg,
    dueThisMonth,
    stations,
    bankAccounts,
  ] = await Promise.all([
    prisma.expense.count({ where: payrollWhere }),
    prisma.expense.findMany({
      where: payrollWhere,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: {
        station: { select: { id: true, name: true, code: true } },
        payeeUser: { select: { id: true, email: true, firstName: true, lastName: true } },
        recordedBy: { select: { id: true, email: true, firstName: true, lastName: true } },
        approvedBy: { select: { id: true, email: true, firstName: true, lastName: true } },
        bankAccount: {
          select: { bankName: true, accountNumber: true, accountName: true },
        },
      },
    }),
    prisma.expense.findMany({
      where: { ...payrollWhere, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: 8,
      include: {
        station: { select: { id: true, name: true, code: true } },
        payeeUser: { select: { id: true, email: true, firstName: true, lastName: true } },
      },
    }),
    prisma.expense.findMany({
      where: { ...payrollWhere, status: "APPROVED" },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: {
        station: { select: { id: true, name: true, code: true } },
        payeeUser: { select: { id: true, email: true, firstName: true, lastName: true } },
        approvedBy: { select: { id: true, email: true, firstName: true, lastName: true } },
      },
    }),
    prisma.expense.groupBy({
      by: ["status"],
      where: payrollWhere,
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.expense.aggregate({
      where: {
        ...payrollWhere,
        status: "APPROVED",
        createdAt: { gte: monthStart },
      },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    listPayrollDueThisMonth({
      tenantId: actor.tenantId,
      organizationId: activeOrgId ?? actor.organizationId,
    }),
    prisma.station.findMany({
      where: stationWhere,
      select: {
        id: true,
        name: true,
        code: true,
        staff: {
          where: { status: "ACTIVE" },
          select: { id: true, email: true, firstName: true, lastName: true },
          orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        },
      },
      orderBy: { name: "asc" },
    }),
    prisma.bankAccount.findMany({
      where: orgStationBankAccountWhere({
        tenantId: actor.tenantId,
        organizationId: actor.organizationId ?? activeOrgId,
        isActive: true,
      }),
      select: {
        id: true,
        bankName: true,
        accountName: true,
        accountNumber: true,
      },
      orderBy: { bankName: "asc" },
    }),
  ]);

  const pendingAmount = Number(statusGroups.find((g) => g.status === "PENDING")?._sum.amount ?? 0);
  const pendingCount = statusGroups.find((g) => g.status === "PENDING")?._count._all ?? 0;
  const approvedAmount = Number(statusGroups.find((g) => g.status === "APPROVED")?._sum.amount ?? 0);
  const paidThisMonth = Number(paidThisMonthAgg._sum.amount ?? 0);
  const paidThisMonthCount = paidThisMonthAgg._count._all;

  const insightStats = buildPctStats([
    {
      key: "paidMonth",
      label: "Paid this month",
      value: paidThisMonth,
      color: "#10b981",
      format: (n) => fmtMoney(n),
    },
    {
      key: "pending",
      label: "Awaiting approval",
      value: pendingAmount,
      color: "#d97706",
      format: (n) => fmtMoney(n),
    },
    {
      key: "approved",
      label: "Total disbursed",
      value: approvedAmount,
      color: "#0ea5e9",
      format: (n) => fmtMoney(n),
    },
    {
      key: "due",
      label: "Staff due this month",
      value: dueThisMonth.length,
      color: "#6366f1",
      format: (n) => String(n),
    },
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / take));
  const initialMeta = {
    page,
    pageSize: take,
    totalCount,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  };

  const monthLabel = monthStart.toLocaleString("en-NG", { month: "long", year: "numeric" });

  return (
    <PayrollManager
      initialRows={JSON.parse(JSON.stringify(payrollRows))}
      initialMeta={initialMeta}
      upcoming={JSON.parse(JSON.stringify(upcoming))}
      recent={JSON.parse(JSON.stringify(recent))}
      dueThisMonth={JSON.parse(JSON.stringify(dueThisMonth))}
      stations={JSON.parse(JSON.stringify(stations))}
      bankAccounts={JSON.parse(JSON.stringify(bankAccounts))}
      insightStats={insightStats}
      pendingCount={pendingCount}
      paidThisMonthCount={paidThisMonthCount}
      monthLabel={monthLabel}
      canWrite={hasPermission(actor, PERMISSIONS.TENANT_EXPENSES_WRITE.key)}
    />
  );
}