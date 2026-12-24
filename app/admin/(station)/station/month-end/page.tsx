import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { periodOf, periodState } from "@/lib/finance/periods";
import { MonthEnd } from "@/components/finance/month-end";

function previousPeriod(period: string) {
  const [y, m] = period.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
const currentPeriod = (timeZone: string) => periodOf(new Date(), timeZone);

/** FIN-005: month-end close checklist and period lock. */
export default async function MonthEndPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, "STATION");
  const policy = await getTenantPolicy(actor.tenantId);
  const { period: asked } = await searchParams;
  const period = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : previousPeriod(currentPeriod(policy.timezone));
  const state = await periodState(actor.tenantId, period);
  return (
    <div className="space-y-6">
      <PageHeader title="Month-end close" />
      <p className="max-w-2xl text-sm text-muted-foreground">
        Work through the checklist, then close the month. A closed month can&apos;t be changed: station-day records and expense decisions dated in it are locked, and corrections go into the current month. Only the owner can close or reopen.
      </p>
      <MonthEnd initial={JSON.parse(JSON.stringify(state))} isOwner={actor.isOwner} />
    </div>
  );
}
