import Link from "next/link";
import { Calendar, ChevronLeft, Lock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/ds";
import { formatDestination, formatHumanReadableDate } from "@/lib/utils";
import type { FleetPnlTableRow } from "@/app/admin/(fleet)/fleet-pnl-report/fleet-pnl-columns";
import type { SupplierType } from "@/lib/generated/prisma/client";
import { DeliveryActionsMenu } from "./delivery-actions-menu";
import { DeliveryOverviewCards } from "./delivery-overview-cards";
import { DeliveryPnlBreakdownTable } from "./delivery-pnl-breakdown";
import { DeliveryStatCards } from "./delivery-stat-cards";
import type { StationOption } from "./edit-delivery-dialog";
import {
  deliveryStatCards,
  fmtMoneyLocal,
  fmtQty,
  paymentStatusBadge,
  summarizeDelivery,
  type DeliveryRecord,
} from "./delivery-summary";

const TH = "h-9 px-3 py-2 font-bold uppercase tracking-wider text-muted-foreground";

/**
 * Delivery (sale) details (UX-008). A server component: the figures are
 * worked out once here; the Actions menu and the P&L table are client islands.
 */
export function SalesDetailsManager({
  delivery,
  pnlBreakdownRow = null,
  orderReference,
  stations = [],
  supplierType = null,
}: {
  delivery: DeliveryRecord;
  pnlBreakdownRow?: FleetPnlTableRow | null;
  orderId?: string | null;
  orderReference?: string | null;
  stations?: StationOption[];
  supplierType?: SupplierType | null;
}) {
  const s = summarizeDelivery(delivery, pnlBreakdownRow, supplierType);
  const badge = paymentStatusBadge(delivery.status);
  const transactions = delivery.transactions || [];
  // Shown unless every logistics field is "N/A" and there is no transport, as before.
  const showLogistics = Boolean(delivery.transport) || s.transporterName !== "N/A" || s.truckPlate !== "N/A" || s.driverName !== "N/A";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-card text-card-foreground p-4 rounded-xl border shadow-sm">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" asChild className="shrink-0 h-9 w-9" aria-label="Back to deliveries">
            <Link href="/admin/fleet/deliveries">
              <ChevronLeft className="size-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-xl font-bold tracking-tight flex items-center gap-2 flex-wrap">
              Delivery to {s.recipientName}
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
              <Badge variant="secondary" className="font-mono text-xs uppercase">{s.productType}</Badge>
            </h1>
            <p className="text-sm text-muted-foreground flex items-center gap-3 mt-1 flex-wrap">
              <span className="flex items-center gap-1">
                <Calendar className="size-3.5" />
                {formatHumanReadableDate(delivery.createdAt)}
              </span>
              {delivery.transport?.destination && (
                <span className="flex items-center gap-1">
                  <MapPin className="size-3.5" />
                  {formatDestination(delivery.transport.destination)}
                </span>
              )}
              {orderReference && <span className="flex items-center gap-1 font-mono text-xs">Order {orderReference}</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-wrap">
          {s.isTransportFinalized && (
            <Badge variant="outline" className="h-9 px-3 gap-1.5 bg-muted/40 text-muted-foreground border-dashed">
              <Lock className="size-3.5 text-muted-foreground" />
              Transport Finalized
            </Badge>
          )}
          <DeliveryActionsMenu delivery={delivery} summary={s} stations={stations} />
        </div>
      </div>

      {s.isTransportFinalized && (
        <Alert className="border-border/60 bg-muted/40 text-foreground py-2.5">
          <Lock className="h-4 w-4 text-muted-foreground shrink-0" />
          <AlertTitle className="text-xs font-semibold mb-0">
            Transport finalized ({delivery.transport?.status}) — Reopen the trip to correct the selling price, then finalize again.
          </AlertTitle>
        </Alert>
      )}

      <DeliveryStatCards cards={deliveryStatCards(s, pnlBreakdownRow)} withPnl={Boolean(pnlBreakdownRow)} />

      <DeliveryOverviewCards
        pnl={pnlBreakdownRow}
        summary={s}
        transportCostBorneBy={delivery.transportCostBorneBy}
        showLogistics={showLogistics}
      />

      {pnlBreakdownRow && (
        <Card className="shadow-xs border-border/40 bg-card">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Cost &amp; Revenue Breakdown</CardTitle>
            <CardDescription>
              {fmtQty(pnlBreakdownRow.litersDespatched ?? pnlBreakdownRow.litersOrdered)} {s.volumeUnit} despatched
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <DeliveryPnlBreakdownTable row={pnlBreakdownRow} />
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        <h2 className="text-lg font-semibold tracking-tight">Payment History</h2>
        <div className="rounded-xl border border-border/40 overflow-hidden bg-card shadow-xs">
          <Table className="w-full text-xs">
            <TableHeader className="bg-muted/50 border-b border-border/50">
              <TableRow className="hover:bg-transparent">
                <TableHead className={TH}>Date</TableHead>
                <TableHead className={TH}>Method</TableHead>
                <TableHead className={TH}>Description</TableHead>
                <TableHead className={TH}>Ref</TableHead>
                <TableHead className={`${TH} text-right`}>Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-border/50">
              {transactions.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">No payments recorded yet.</TableCell>
                </TableRow>
              ) : (
                transactions.map((tx) => (
                  <TableRow key={tx.id} className="hover:bg-muted/20">
                    <TableCell className="px-3 py-3 text-foreground/90 whitespace-nowrap">{formatHumanReadableDate(tx.createdAt)}</TableCell>
                    <TableCell className="px-3 py-3 font-medium text-foreground">{tx.paymentMethod || "N/A"}</TableCell>
                    <TableCell className="px-3 py-3 text-muted-foreground">{tx.description || "—"}</TableCell>
                    <TableCell className="px-3 py-3 text-muted-foreground font-mono text-xs">{tx.reference || "—"}</TableCell>
                    <TableCell className="px-3 py-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      +{fmtMoneyLocal(Number(tx.amount))}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
