// Server components: the "Fuel Dispenses" and "Wallet Ledger" tab panels.
import type { ReactNode } from "react";
import { Fuel, Receipt, type LucideIcon } from "lucide-react";

import { Card } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { AppIcon } from "@/components/ui/app-icon";
import { nairaAmount } from "./client-dashboard-model";
import { LocalDate } from "./local-date";
import { StatusBadge } from "@/components/ds";
import { fillStatusLabel, fillStatusTone } from "../_components/fill-labels";

export type FuelOrderRow = {
  id: string;
  createdAt: string;
  liters: number;
  productType: string;
  pricePerLiter: number;
  totalAmount: number;
  status: string;
  decisionNote?: string | null;
  station?: { name: string } | null;
  vehicle?: { plateNumber: string } | null;
  driver?: { fullName: string } | null;
};

export type WalletLedgerRow = {
  id: string;
  createdAt: string;
  type: string;
  amount: number;
  balanceAfter: number;
  description?: string | null;
  reference?: string | null;
};

function HistoryPanel({
  title,
  description,
  emptyIcon,
  emptyText,
  isEmpty,
  headers,
  children,
}: {
  title: string;
  description: string;
  emptyIcon: LucideIcon;
  emptyText: string;
  isEmpty: boolean;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <Card className="p-5 sm:p-6 space-y-4 rounded-2xl border-border bg-card">
      <div className="border-b border-border pb-3">
        <h3 className="text-sm font-bold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>

      {isEmpty ? (
        <div className="text-center py-12 text-xs text-muted-foreground space-y-2">
          <AppIcon icon={emptyIcon} size={28} strokeWidth={2} className="mx-auto text-muted-foreground/40" />
          <p>{emptyText}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground text-left">
                {headers.map((h) => (
                  <th key={h} className="py-2.5 px-3">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">{children}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function OrdersPanel({ orders }: { orders: FuelOrderRow[] }) {
  return (
    <HistoryPanel
      title="Fuel Dispense History"
      description="Verified fuel collections made by authorized drivers at station network branches."
      emptyIcon={Fuel}
      emptyText="No fuel dispenses recorded yet."
      isEmpty={orders.length === 0}
      headers={["Date", "Station Branch", "Vehicle", "Driver", "Volume", "Price / L", "Total Amount", "Status"]}
    >
      {orders.map((o) => (
        <tr key={o.id} className="hover:bg-muted/30 transition-colors">
          <td className="py-3 px-3 text-muted-foreground font-mono">
            <LocalDate value={o.createdAt} />
          </td>
          <td className="py-3 px-3 font-semibold text-foreground">{o.station?.name}</td>
          <td className="py-3 px-3 font-mono font-medium">{o.vehicle?.plateNumber}</td>
          <td className="py-3 px-3">{o.driver?.fullName}</td>
          <td className="py-3 px-3 font-mono">
            <span className="font-bold">{o.liters} L</span>{" "}
            <span className="text-xs text-muted-foreground">({o.productType})</span>
          </td>
          <td className="py-3 px-3 font-mono">₦{o.pricePerLiter}</td>
          <td className="py-3 px-3 font-mono font-bold text-foreground">{nairaAmount(o.totalAmount)}</td>
          <td className="py-3 px-3">
            <StatusBadge status={fillStatusTone(o.status, o.decisionNote)}>{fillStatusLabel(o.status, o.decisionNote)}</StatusBadge>
          </td>
        </tr>
      ))}
    </HistoryPanel>
  );
}

export function LedgerPanel({ ledgers }: { ledgers: WalletLedgerRow[] }) {
  return (
    <HistoryPanel
      title="Financial Transactions & Top-Ups"
      description="Complete audit ledger of prepaid wallet fundings, postpaid debt settlements, and fuel debits."
      emptyIcon={Receipt}
      emptyText="No ledger transactions recorded yet."
      isEmpty={ledgers.length === 0}
      headers={["Date", "Type", "Amount", "Description / Reference", "Balance After"]}
    >
      {ledgers.map((l) => (
        <tr key={l.id} className="hover:bg-muted/30 transition-colors">
          <td className="py-3 px-3 text-muted-foreground font-mono">
            <LocalDate value={l.createdAt} />
          </td>
          <td className="py-3 px-3">
            <Badge
              variant="outline"
              className={
                l.type === "CREDIT"
                  ? "text-xs font-mono text-primary border-primary/30 bg-primary/10"
                  : "text-xs font-mono border-border bg-muted/50"
              }
            >
              {l.type}
            </Badge>
          </td>
          <td className="py-3 px-3 font-mono font-bold text-foreground">{nairaAmount(l.amount)}</td>
          <td className="py-3 px-3 text-muted-foreground font-mono">{l.description || l.reference || "—"}</td>
          <td className="py-3 px-3 font-mono font-medium">{nairaAmount(l.balanceAfter)}</td>
        </tr>
      ))}
    </HistoryPanel>
  );
}
