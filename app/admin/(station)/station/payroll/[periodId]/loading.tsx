import { TableSkeleton } from "@/components/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function PayrollPeriodStaffLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-5 w-full max-w-2xl" />
      <TableSkeleton
        title="Staff"
        description="Loading staff for this period…"
        headers={["Staff", "Status", "Amount", ""]}
        rows={8}
      />
    </div>
  );
}