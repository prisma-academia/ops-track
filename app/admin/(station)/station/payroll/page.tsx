import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PayrollManager } from "./payroll-manager";
import { loadStationPayrollContext } from "@/lib/payroll/load-station-payroll";

export const metadata = { title: "Payroll" };

export default async function PayrollPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_EXPENSES_READ.key);
  const ctx = await loadStationPayrollContext(actor);

  return (
    <PayrollManager
      periods={JSON.parse(JSON.stringify(ctx.periods))}
      payrollConfig={JSON.parse(JSON.stringify(ctx.payrollConfig))}
      stations={JSON.parse(JSON.stringify(ctx.stations))}
      bankAccounts={JSON.parse(JSON.stringify(ctx.bankAccounts))}
      canWrite={ctx.canWrite}
    />
  );
}