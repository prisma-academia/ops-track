import { ChartsSkeleton, KpiTilesSkeleton, PerformersSkeleton } from "../_components/overview-skeletons";

export default function FleetOverviewLoading() {
  return (
    <section className="grid gap-3 md:grid-cols-2 space-y-3">
      <KpiTilesSkeleton />
      <ChartsSkeleton />
      <PerformersSkeleton />
    </section>
  );
}
