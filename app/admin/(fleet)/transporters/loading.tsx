import { PageLoadingSignal } from "@/components/page-loading-signal";
import { DataTableToolbar } from "@/components/data-table-toolbar";
import { TableSkeleton } from "@/components/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function TransportersLoading() {
  return (
    <>
      <PageLoadingSignal />
    <div className="space-y-6">
      <DataTableToolbar
        title="Transporters"
        description="Manage third-party transport companies and haulage partners."
        action={<Skeleton className="h-9 w-28 rounded-md" />}
      />
      <TableSkeleton
        headers={[
          "Transporter Name",
          "Contact Person",
          "Phone",
          "Email",
          "Trucks",
          "Active Trips",
          "Status",
        ]}
        rows={8}
      />
    </div>
  </>
  );
}
