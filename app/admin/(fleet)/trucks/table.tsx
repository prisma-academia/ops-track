"use client";

import { Truck as TruckIcon, Edit, Ban, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { apiPatch } from "@/lib/client/api";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { DataTableV2, type DataTableV2Column, StatusBadge, Litres, EmptyState } from "@/components/ds";
import { formatDate } from "@/lib/format";
import type { TableState } from "@/lib/ui/table-state";

export type TruckRow = {
  id: string;
  name: string;
  transporterName: string;
  capacityLiters: string;
  status: string;
  isActive: boolean;
  transportCount: number;
  createdAt: string;
};

function ToggleTruckStatusAction({ truck }: { truck: TruckRow }) {
  const router = useRouter();
  const [isToggling, setIsToggling] = useState(false);
  const [open, setOpen] = useState(false);
  const isCurrentlyActive = truck.isActive;

  const handleToggle = async () => {
    setIsToggling(true);
    const res = await apiPatch(`/api/tenant/fleet/trucks/${truck.id}`, { isActive: !isCurrentlyActive });
    setIsToggling(false);
    if (res.error) {
      toast.error(res.error.message);
    } else {
      toast.success(`Truck ${isCurrentlyActive ? "deactivated" : "activated"}`);
      setOpen(false);
      router.refresh();
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`${isCurrentlyActive ? "Deactivate" : "Activate"} ${truck.name}`}>
          {isCurrentlyActive ? <Ban className="w-4 h-4 text-destructive" aria-hidden="true" /> : <CheckCircle className="w-4 h-4 text-success" aria-hidden="true" />}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{isCurrentlyActive ? `Deactivate ${truck.name}?` : `Activate ${truck.name}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {isCurrentlyActive
              ? "It will be hidden from selection lists. Its trips and records stay."
              : "It will be available for new trips again."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isToggling}>Cancel</AlertDialogCancel>
          <Button variant={isCurrentlyActive ? "destructive" : "default"} onClick={handleToggle} disabled={isToggling}>
            {isToggling ? (isCurrentlyActive ? "Deactivating…" : "Activating…") : isCurrentlyActive ? "Deactivate" : "Activate"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const columns: DataTableV2Column<TruckRow>[] = [
  {
    key: "name",
    header: "Truck",
    sortable: true,
    cell: (t) => (
      <span className="flex items-center gap-3 py-1">
        <span className="size-10 flex items-center justify-center shrink-0 text-primary bg-primary/10 rounded-md">
          <TruckIcon className="w-5 h-5" aria-hidden="true" />
        </span>
        <span className="flex flex-col">
          <span className="font-semibold text-foreground">{t.name}</span>
          <span className="text-xs text-muted-foreground">{t.transporterName}</span>
        </span>
      </span>
    ),
  },
  { key: "capacityLiters", header: "Capacity", sortable: true, align: "right", cell: (t) => <Litres value={t.capacityLiters} decimals={0} /> },
  {
    key: "status",
    header: "Status",
    sortable: true,
    cell: (t) => (t.isActive ? <StatusBadge status={t.status} /> : <StatusBadge tone="danger">Deactivated</StatusBadge>),
  },
  { key: "transportCount", header: "Trips", sortable: true, align: "right", cell: (t) => t.transportCount.toLocaleString() },
  { key: "createdAt", header: "Added", sortable: true, cell: (t) => formatDate(t.createdAt) },
  {
    key: "actions",
    header: "Actions",
    hideHeader: true,
    align: "right",
    cell: (t) => (
      <span className="flex justify-end gap-1">
        <Button variant="ghost" size="icon" asChild>
          <Link href={`/admin/fleet/trucks/${t.id}/edit`} aria-label={`Edit ${t.name}`}>
            <Edit className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        </Button>
        <ToggleTruckStatusAction truck={t} />
      </span>
    ),
  },
];

const STATUSES = [
  { value: "", label: "All statuses" },
  { value: "ACTIVE", label: "Active" },
  { value: "MAINTENANCE", label: "Maintenance" },
  { value: "OFFLINE", label: "Offline" },
  { value: "ISSUE", label: "Issue" },
];

function StatusFilter({ value }: { value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      <span className="sr-only">Status</span>
      <select
        value={value}
        onChange={(e) => {
          const p = new URLSearchParams(params.toString());
          if (e.target.value) p.set("status", e.target.value);
          else p.delete("status");
          p.delete("page");
          router.push(`${pathname}?${p.toString()}`, { scroll: false });
        }}
        className="h-9 rounded-md border bg-background px-2 text-foreground"
      >
        {STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** UX-002: first screen on DataTable v2 (URL state, sortable headers, row links, full CSV export). */
export function TrucksTable({ rows, total, state, status }: { rows: TruckRow[]; total: number; state: TableState; status: string }) {
  return (
    <DataTableV2
      label="Trucks"
      columns={columns}
      rows={rows}
      rowKey={(t) => t.id}
      rowHref={(t) => `/admin/fleet/trucks/${t.id}`}
      total={total}
      state={state}
      searchPlaceholder="Search by name, plate, number or transporter…"
      exportHref="/api/tenant/fleet/trucks/export"
      savedViewsKey="fleet.trucks"
      toolbar={<StatusFilter value={status} />}
      empty={
        state.q ? undefined : status ? (
          <EmptyState title="No trucks with this status" description="Choose another status or All statuses." />
        ) : (
          <EmptyState
            title="No trucks yet"
            description="Add the trucks you dispatch so trips, costs and documents can be tracked against them."
            action={
              <Button asChild>
                <Link href="/admin/fleet/trucks/new">Add truck</Link>
              </Button>
            }
          />
        )
      }
    />
  );
}
