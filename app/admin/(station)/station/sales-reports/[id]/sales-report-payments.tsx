"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { format } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, DataTableColumnHeader } from "@/components/tables";
import { FileViewerModal } from "@/components/file-viewer-modal";
import { formatTimeOnly } from "@/lib/utils";
import { fmtMoney, isLegacyLine, sourceLabel, statusVariant, type PaymentLine } from "./sales-report-model";
import { PaymentDetailsSheet } from "./payment-details-sheet";
import { PaymentReviewDialog } from "./payment-review-dialog";
import { usePaymentReview } from "./use-payment-review";

function paymentColumns(
  onReview: (line: PaymentLine) => void,
  onDetails: (line: PaymentLine) => void,
): ColumnDef<PaymentLine>[] {
  return [
    {
      accessorKey: "logDate",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Date & Time" />,
      meta: { label: "Date & Time" },
      enableHiding: false,
      cell: ({ row }) => {
        const time = row.original.createdAt ? formatTimeOnly(row.original.createdAt) : null;
        return (
          <div className="flex flex-col">
            <span className="text-foreground">{format(new Date(row.original.logDate), "LLL dd, y")}</span>
            {time && <span className="text-xs text-muted-foreground font-mono">{time}</span>}
          </div>
        );
      },
    },
    {
      accessorKey: "sourceType",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Source" />,
      meta: { label: "Source" },
      cell: ({ row }) => <span>{sourceLabel(row.original.sourceType)}</span>,
    },
    {
      accessorKey: "method",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Payment" />,
      meta: { label: "Payment" },
      cell: ({ row }) => <Badge variant="outline">{row.original.label}</Badge>,
    },
    {
      accessorKey: "amount",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Amount sent" />,
      meta: { label: "Amount sent" },
      cell: ({ row }) => <span className="font-mono font-semibold tabular-nums">{fmtMoney(row.original.amount)}</span>,
    },
    {
      accessorKey: "bankName",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Bank" />,
      meta: { label: "Bank" },
      cell: ({ row }) => <span>{row.original.bankName}</span>,
    },
    {
      accessorKey: "accountNumber",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Account" />,
      meta: { label: "Account" },
      cell: ({ row }) => <span className="font-mono text-muted-foreground">{row.original.accountNumber}</span>,
    },
    {
      accessorKey: "status",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
      meta: { label: "Status" },
      cell: ({ row }) => <Badge variant={statusVariant[row.original.status]}>{row.original.status}</Badge>,
    },
    {
      id: "actions",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Action" />,
      meta: { label: "Action" },
      enableHiding: false,
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={isLegacyLine(row.original)}
            onClick={() => onReview(row.original)}
          >
            Review
          </Button>
          <Button size="sm" variant="outline" onClick={() => onDetails(row.original)}>
            Details
          </Button>
        </div>
      ),
    },
  ];
}

/** Client island: the payments table with its review dialog, details sheet and receipt viewer. */
export function SalesReportPayments({
  stationId,
  reportId,
  paymentLines,
}: {
  stationId: string;
  reportId: string;
  paymentLines: PaymentLine[];
}) {
  const review = usePaymentReview(stationId, reportId);
  const [detailsRow, setDetailsRow] = React.useState<PaymentLine | null>(null);
  const [viewer, setViewer] = React.useState<{ url: string | null; name?: string; open: boolean }>({
    url: null,
    open: false,
  });

  const openReview = review.openFor;
  // Columns are built once, like before the split; the callbacks only call state setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const columns = React.useMemo(() => paymentColumns(openReview, setDetailsRow), []);

  return (
    <>
      <Card className="border-border/60 py-0 shadow-xs">
        <CardHeader className="border-b border-border px-5 py-4">
          <CardTitle className="text-sm font-semibold">Amounts sent</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable
            columns={columns}
            data={paymentLines}
            tableId="station-sales-report-payments"
            emptyMessage="No POS or transfer amounts were sent for this sale."
            hideToolbar
            hidePagination
            pageSize={50}
            getRowClassName={(row) => (row.isCurrent ? "bg-primary/5" : undefined)}
          />
        </CardContent>
      </Card>

      <PaymentDetailsSheet
        row={detailsRow}
        onClose={() => setDetailsRow(null)}
        onOpenReceipt={(url, name) => setViewer({ url, name, open: true })}
      />

      <FileViewerModal
        isOpen={viewer.open}
        onClose={() => setViewer((prev) => ({ ...prev, open: false }))}
        fileUrl={viewer.url}
        fileName={viewer.name}
      />

      <PaymentReviewDialog review={review} />
    </>
  );
}
