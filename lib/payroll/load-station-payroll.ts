import { prisma } from "@/lib/db/client";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { orgStationBankAccountWhere } from "@/lib/bank-accounts/queries";
import { parsePayrollSettings, type PayrollSettings } from "@/lib/payroll/settings";
import { buildPayrollPeriods, type PayrollPeriodRow } from "@/lib/payroll/periods";

export type StationPayrollStaffUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

export type StationPayrollStation = {
  id: string;
  name: string;
  code: string;
  staff: StationPayrollStaffUser[];
};

export async function loadStationPayrollContext(actor: TenantActor) {
  const activeOrgId = await resolveActiveOrgId(actor);

  const lookbackStart = new Date();
  lookbackStart.setMonth(lookbackStart.getMonth() - 8);
  lookbackStart.setHours(0, 0, 0, 0);

  const stationWhere: Record<string, unknown> = {
    tenantId: actor.tenantId,
    ...(activeOrgId ? { organizationId: activeOrgId } : {}),
  };

  const expenseWhere: Record<string, unknown> = {
    tenantId: actor.tenantId,
    context: "STATION",
    category: "SALARY",
    createdAt: { gte: lookbackStart },
    ...(activeOrgId ? { station: { organizationId: activeOrgId } } : {}),
  };

  const [tenant, stations, expenses, bankAccounts] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true },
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
    prisma.expense.findMany({
      where: expenseWhere,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        stationId: true,
        payeeUserId: true,
        amount: true,
        status: true,
        createdAt: true,
      },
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

  const payrollConfig: PayrollSettings = parsePayrollSettings(tenant?.settingsJson);
  const periods: PayrollPeriodRow[] = buildPayrollPeriods({
    settings: payrollConfig,
    stations,
    expenses,
  });

  return {
    payrollConfig,
    periods,
    stations: stations as StationPayrollStation[],
    bankAccounts,
    canWrite: hasPermission(actor, PERMISSIONS.TENANT_EXPENSES_WRITE.key),
  };
}