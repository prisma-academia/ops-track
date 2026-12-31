import { notFound } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { loadStationPayrollContext } from "@/lib/payroll/load-station-payroll";
import { PayrollPeriodStaff } from "./payroll-period-staff";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ periodId: string }>;
}) {
  const { periodId } = await params;
  const decoded = decodeURIComponent(periodId);
  return { title: `Payroll — ${decoded}` };
}

export default async function PayrollPeriodStaffPage({
  params,
}: {
  params: Promise<{ periodId: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_EXPENSES_READ.key);
  const { periodId } = await params;
  const id = decodeURIComponent(periodId);

  const ctx = await loadStationPayrollContext(actor);
  const period = ctx.periods.find((p) => p.id === id);
  if (!period) notFound();

  return (
    <PayrollPeriodStaff
      period={JSON.parse(JSON.stringify(period))}
      payrollConfig={JSON.parse(JSON.stringify(ctx.payrollConfig))}
      stations={JSON.parse(JSON.stringify(ctx.stations))}
      bankAccounts={JSON.parse(JSON.stringify(ctx.bankAccounts))}
      canWrite={ctx.canWrite}
    />
  );
}