import { KpiStatCardsSkeleton } from "@/components/kpi-stat-cards-skeleton";
import { TableSkeleton } from "@/components/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * UX-009: generic route loading state (title, KPI row, table), for module
 * groups without a page-specific skeleton. Announced politely to screen readers.
 */
export function PageSkeleton({ kpis = 4, rows = 8 }: { kpis?: number; rows?: number }) {
  return (
    <div className="space-y-6" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="space-y-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {kpis > 0 ? <KpiStatCardsSkeleton count={kpis} /> : null}
      <TableSkeleton rows={rows} />
    </div>
  );
}
