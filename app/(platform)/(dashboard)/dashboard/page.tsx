import { requirePlatformPage } from "@/lib/auth/page-guards";
import { getPlatformOverviewData } from "@/lib/platform/overview";
import { businessHealth } from "@/lib/platform/business-metrics";
import { PlatformOverviewDashboard } from "./overview-dashboard";
import { BusinessHealthSection } from "./business-health";

export default async function PlatformOverviewPage() {
  await requirePlatformPage();
  const [data, health] = await Promise.all([getPlatformOverviewData(), businessHealth()]);
  return <PlatformOverviewDashboard data={data} business={<BusinessHealthSection health={health} />} />;
}
