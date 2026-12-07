import { TableSkeleton } from "@/components/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function PayrollLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-28 w-full rounded-2xl" />
      <TableSkeleton
        title="Payroll schedule"
        description="Loading periods…"
        headers={["Period", "Type", "Countdown", "Staff", "Disbursed"]}
        rows={6}
      />
    </div>
  );
}