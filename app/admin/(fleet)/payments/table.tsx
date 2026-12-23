"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/data-table";
import { CreditCard, ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { useRouter, useSearchParams } from "next/navigation";
import { formatTransactionCategoryLabel } from "@/lib/finance/transaction-labels";

export type PaymentRow = {
  id: string;
  reference: string;
  type: string; // INFLOW | OUTFLOW
  category: string;
  counterpartyName: string | null;
  amount: number;
  paymentMethod: string;
  bankAccount: string | null;
  createdAt: string;
  tripDestination?: string | null;
  description?: string | null;
};

const columns: ColumnDef<PaymentRow>[] = [
  { 
    accessorKey: "counterpartyName", 
    header: "Beneficiary / Source",
    cell: ({ row }) => {
      const isOutflow = row.original.type === "OUTFLOW";
      const name = row.original.counterpartyName || (isOutflow ? "General Fleet Outflow" : "Direct Inflow");
      const subtitleParts = [
        row.original.paymentMethod || "Bank Transfer",
        row.original.bankAccount,
        row.original.tripDestination ? `Trip: ${row.original.tripDestination}` : null,
      ].filter(Boolean);
      const subtitle = subtitleParts.join(" • ");

      return (
        <div className="flex items-center gap-3 py-1">
          <div className={`size-10 flex items-center justify-center shrink-0 rounded-md ${isOutflow ? 'text-red-600 bg-red-600/10' : 'text-green-600 bg-green-600/10'}`}>
            {isOutflow ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownLeft className="w-5 h-5" />}
          </div>
          <div className="flex flex-col min-w-0 max-w-[320px]">
            <span className="font-semibold text-foreground truncate" title={name}>{name}</span>
            <span className="text-xs text-muted-foreground truncate" title={subtitle}>
              {subtitle}
            </span>
          </div>
        </div>
      );
    }
  },
  { 
    accessorKey: "reference", 
    header: "Reference",
    cell: ({ row }) => (
      <span className="font-mono text-xs font-semibold text-foreground">
        {row.original.reference}
      </span>
    ),
  },
  { 
    accessorKey: "category", 
    header: "Category",
    cell: ({ row }) => (
      <span>{formatTransactionCategoryLabel(row.original.category)}</span>
    )
  },
  { 
    accessorKey: "amount", 
    header: "Amount",
    cell: ({ row }) => {
      const amount = row.original.amount;
      const isOutflow = row.original.type === "OUTFLOW";
      return (
        <span className={isOutflow ? "text-red-600 font-medium" : "text-green-600 font-medium"}>
          {isOutflow ? "-" : "+"}₦{amount.toLocaleString()}
        </span>
      );
    }
  },
  { 
    accessorKey: "type", 
    header: "Type",
    cell: ({ row }) => {
      const type = row.original.type;
      return (
        <Badge variant={type === "INFLOW" ? "default" : "secondary"} className={type === "INFLOW" ? "bg-green-600/10 text-green-700 hover:bg-green-600/20" : "bg-red-600/10 text-red-700 hover:bg-red-600/20"}>
          {type}
        </Badge>
      );
    }
  },
  { 
    accessorKey: "createdAt", 
    header: "Date",
    cell: ({ row }) => {
      const dateStr = row.original.createdAt;
      const date = new Date(dateStr);
      return (
        <div className="flex flex-col">
          <span>{date.toLocaleDateString()}</span>
          <span suppressHydrationWarning className="text-xs text-muted-foreground">
            {formatDistanceToNow(date, { addSuffix: true })}
          </span>
        </div>
      );
    }
  },
];

export function PaymentsTable({
  data,
  filterNode,
  headerAction,
  serverPagination
}: {
  data: PaymentRow[];
  filterNode?: React.ReactNode;
  headerAction?: React.ReactNode;
  serverPagination?: any;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const handlePageChange = (newPage: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", newPage.toString());
    router.push(`?${params.toString()}`);
  };

  const handlePageSizeChange = (newSize: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("take", newSize.toString());
    params.delete("page");
    router.push(`?${params.toString()}`);
  };

  return (
    <DataTable
      columns={columns}
      data={data}
      rowHref={(s) => `/admin/finance/payments/${s.id}`}
      filterColumnId="counterpartyName"
      searchPlaceholder="Search station or client…"
      filterNode={filterNode}
      headerAction={headerAction}
      {...(serverPagination ? {
        serverPagination: {
          ...serverPagination,
          onPageChange: handlePageChange,
          onPageSizeChange: handlePageSizeChange,
        }
      } : {})}
    />
  );
}
