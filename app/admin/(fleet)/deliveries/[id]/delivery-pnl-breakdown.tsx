"use client";

import { useMemo } from "react";
import { DataTable } from "@/components/tables";
import { getFleetPnlDetailsColumns, type FleetPnlTableRow } from "@/app/admin/(fleet)/fleet-pnl-report/fleet-pnl-columns";

// The column definitions hold render functions, so this table stays on the client.
export function DeliveryPnlBreakdownTable({ row }: { row: FleetPnlTableRow }) {
  const columns = useMemo(() => getFleetPnlDetailsColumns(), []);
  const data = useMemo(() => [row], [row]);
  return (
    <DataTable
      columns={columns}
      data={data}
      tableId="delivery-pnl-breakdown-v3"
      hideSearch
      hideDateFilter
      emptyMessage="No breakdown data available for this delivery."
    />
  );
}
