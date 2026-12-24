import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { accountMapping } from "@/lib/finance/accounting-export";
import { todayFor } from "@/lib/finance/bank-reconciliation";
import { PageHeader } from "@/components/shell";
import { AccountingExports } from "./exports";
import { getExportSchedule, previousPeriod } from "@/lib/finance/export-schedule";
import { ExportSchedule } from "./export-schedule";

export const metadata = { title: "Accounting exports" };

/** FIN-010 (US-13.4): journal, trial balance and chart of accounts per month for the accountant, with the account mapping. */
export default async function AccountingExportsPage() {
  const actor = await requireTenantPage();
  const allowed = hasPermission(actor, PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key) || hasPermission(actor, PERMISSIONS.TENANT_FLEET_LEDGER_READ.key);
  if (!allowed) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Accounting exports" />
        <p className="text-sm text-muted-foreground">You need profit report or ledger access to export the books.</p>
      </div>
    );
  }
  const [accounts, today, schedule] = await Promise.all([accountMapping(actor.tenantId), todayFor(actor.tenantId), getExportSchedule(actor.tenantId)]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Accounting exports" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Download the books for your accountant, one month at a time, as CSV or Excel. If your accountant uses their own chart of accounts (QuickBooks, Sage, Zoho), enter their code next to each account: exports carry both codes.
      </p>
      <ExportSchedule initial={schedule} canEdit={actor.isOwner} lastMonth={previousPeriod(today)} />
      <AccountingExports accounts={accounts} defaultPeriod={today.slice(0, 7)} canMap={actor.isOwner} />
    </div>
  );
}
