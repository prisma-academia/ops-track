"use client";

import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TenantStatusBadge } from "../_components/tenant-status-badge";

export type TenantRow = {
  id: string;
  name: string;
  status: string;
  companyEmail: string | null;
  createdAt: string;
  logoUrl: string | null;
  ownerName: string | null;
  trialEndsAt: string | null;
  hasActiveSub: boolean;
  subEndsAt: string | null;
  /** CON-003 health (null for archived or pending-deletion workspaces). */
  healthScore: number | null;
  healthGrade: Grade | null;
  healthSignals: string[];
};

type Grade = "good" | "watch" | "at_risk";
const GRADE: Record<Grade, { label: string; variant: "default" | "secondary" | "destructive" }> = {
  good: { label: "Good", variant: "default" },
  watch: { label: "Watch", variant: "secondary" },
  at_risk: { label: "At risk", variant: "destructive" },
};

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

const columns: ColumnDef<TenantRow>[] = [
  {
    accessorKey: "name",
    header: "Tenant",
    cell: ({ row }) => {
      const tenant = row.original;
      return (
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar size="sm" className="rounded-md after:rounded-md">
            {tenant.logoUrl ? <AvatarImage src={tenant.logoUrl} alt={tenant.name} /> : null}
            <AvatarFallback className="rounded-md text-xs font-semibold">
              {initials(tenant.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <div className="truncate font-medium text-foreground">{tenant.name}</div>
            <div className="truncate text-xs text-muted-foreground">{tenant.companyEmail ?? "—"}</div>
          </div>
        </div>
      );
    },
  },
  {
    accessorKey: "ownerName",
    header: "Owner",
    cell: (info) => (
      <span className="text-sm text-foreground">{(info.getValue() as string | null) ?? "—"}</span>
    ),
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => <TenantStatusBadge status={row.original.status} />,
  },
  {
    id: "billing",
    header: "Billing",
    cell: ({ row }) => {
      const t = row.original;
      const now = new Date();
      if (t.hasActiveSub && t.subEndsAt) {
        const daysLeft = Math.ceil((new Date(t.subEndsAt).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        if (daysLeft <= 15) {
          return <Badge variant="outline" className="text-xs border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">Subscr. expiring ({daysLeft}d)</Badge>;
        }
        return <Badge variant="outline" className="text-xs border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Active</Badge>;
      }
      if (!t.trialEndsAt) return <Badge variant="outline" className="text-xs text-muted-foreground">No trial set</Badge>;
      const daysLeft = Math.ceil((new Date(t.trialEndsAt).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      if (daysLeft < 0) return <Badge variant="outline" className="text-xs border-destructive/30 bg-destructive/10 text-destructive">Trial expired</Badge>;
      if (daysLeft <= 5) return <Badge variant="outline" className="text-xs border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">Trial expiring ({daysLeft}d)</Badge>;
      return <Badge variant="outline" className="text-xs border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300">Trial ({daysLeft}d)</Badge>;
    },
  },
  {
    id: "health",
    header: "Health",
    // Sortable: unknown health sorts last either way.
    accessorFn: (t) => t.healthScore ?? -1,
    sortDescFirst: false,
    cell: ({ row }) => {
      const t = row.original;
      if (t.healthGrade === null || t.healthScore === null) return <span className="text-xs text-muted-foreground">—</span>;
      return (
        <span className="flex items-center gap-1.5" title={t.healthSignals.join("; ") || "No warning signs"}>
          <Badge variant={GRADE[t.healthGrade].variant}>{GRADE[t.healthGrade].label}</Badge>
          <span className="text-xs tabular-nums text-muted-foreground">{t.healthScore}</span>
        </span>
      );
    },
  },
  {
    accessorKey: "createdAt",
    header: "Created",
    cell: (info) => (
      <span className="text-xs text-muted-foreground">
        {new Date(info.getValue() as string).toLocaleDateString()}
      </span>
    ),
  },
];

export function TenantsTable({ data }: { data: TenantRow[] }) {
  const [grade, setGrade] = useState<Grade | "all">("all");
  const rows = useMemo(() => (grade === "all" ? data : data.filter((t) => t.healthGrade === grade)), [data, grade]);
  const count = (g: Grade) => data.filter((t) => t.healthGrade === g).length;
  const filterNode = (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by health">
      {(["all", "at_risk", "watch", "good"] as const).map((g) => (
        <Button key={g} size="sm" variant={grade === g ? "default" : "outline"} aria-pressed={grade === g} onClick={() => setGrade(g)}>
          {g === "all" ? `All (${data.length})` : `${GRADE[g].label} (${count(g)})`}
        </Button>
      ))}
    </div>
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      filterNode={filterNode}
      rowHref={(t) => `/tenants/${t.id}`}
      filterColumnId="name"
      searchPlaceholder="Search by name…"
    />
  );
}
