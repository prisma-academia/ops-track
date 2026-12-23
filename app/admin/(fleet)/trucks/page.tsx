import Link from "next/link";
import { Plus } from "lucide-react";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { DataTableToolbar } from "@/components/data-table-toolbar";
import { Button } from "@/components/ui/button";
import { PlanLimitNotice } from "@/components/billing/plan-limit-notice";
import { tenantScope, trucksRepo, TRUCK_SORTS } from "@/lib/db/repositories";
import { parseTableState } from "@/lib/ui/table-state";
import type { AssetStatus } from "@/lib/generated/prisma/client";
import { TrucksTable } from "./table";

const STATUSES: readonly AssetStatus[] = ["ACTIVE", "MAINTENANCE", "OFFLINE", "ISSUE"];

export default async function TrucksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key, "FLEET");
  const params = await searchParams;
  // UX-002: paging, sort and search come from the URL (DataTable v2).
  const state = parseTableState(params, { sortable: TRUCK_SORTS, defaultSort: null, defaultDir: "desc" });
  const statusParam = typeof params.status === "string" ? params.status : "";
  const status = (STATUSES as readonly string[]).includes(statusParam) ? (statusParam as AssetStatus) : null;

  const { total, rows } = await trucksRepo(tenantScope()).list(state, { status });

  return (
    <div className="space-y-4">
      <DataTableToolbar
        title="Trucks"
        description="Registered fleet vehicles and haulage capacity."
        action={
          <Button asChild>
            <Link href="/admin/fleet/trucks/new">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Add truck
            </Link>
          </Button>
        }
      />
      <PlanLimitNotice tenantId={actor.tenantId} limit="trucks" isOwner={actor.isOwner} />
      <TrucksTable
        rows={rows.map((t) => ({
          id: t.id,
          name: t.name,
          transporterName: t.transporter.name,
          capacityLiters: t.capacityLiters.toString(),
          status: t.status,
          isActive: t.isActive,
          transportCount: t._count.transports,
          createdAt: t.createdAt.toISOString(),
        }))}
        total={total}
        state={state}
        status={status ?? ""}
      />
    </div>
  );
}
