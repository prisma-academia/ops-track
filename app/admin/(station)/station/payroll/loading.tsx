import { TableSkeleton } from "@/components/table-skeleton";
import { TableInsightCardsSkeleton } from "@/components/tables";
import { Skeleton } from "@/components/ui/skeleton";

export default function PayrollLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-28 w-full rounded-2xl" />
      <TableInsightCardsSkeleton />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
      <TableSkeleton
        title="Payroll register"
        description="All salary payments across your stations."
        headers={["Payee", "Station", "Amount", "Status", "Recorded"]}
        rows={8}
      />
    </div>
  );
}