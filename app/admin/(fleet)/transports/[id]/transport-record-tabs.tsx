import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ds";
import { FilePreviewButton } from "@/components/file-viewer-modal";
import { getLossTypeLabel } from "@/lib/fleet/loss-types";
import { formatDate } from "@/lib/format";
import { DeleteLossLogButton } from "./transport-actions";
import { LogIncidentButton, type IncidentLimits } from "./log-incident-dialog";
import {
  distributionTotals,
  transactionCategoryLabel,
  transactionFeeLegLabel,
  type TripDeliveryRow,
  type TripLossLog,
  type TripRecord,
} from "./transport-summary";

const TH = "py-3 px-4 font-semibold text-muted-foreground";
const ROW = "border-b border-border/50 last:border-0 hover:bg-muted/10";
const FOOT = "bg-muted/30 border-t border-border/50 font-bold";

function Heading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="flex justify-between items-end mb-2">
      <div>
        <h3 className="font-semibold text-lg">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

function ReceivedCell({ sale }: { sale: TripDeliveryRow }) {
  if (sale.litersReceived === null || sale.litersReceived === undefined) {
    return <span className="font-medium text-amber-600 dark:text-amber-500">Pending</span>;
  }
  const despatched = Number(sale.litersDespatched || sale.litersSold);
  const received = Number(sale.litersReceived);
  return (
    <div className="flex flex-col items-end">
      <span className="font-medium text-emerald-600 dark:text-emerald-500">{received.toLocaleString()} L</span>
      {despatched !== received && (
        <div className="flex flex-col items-end gap-0.5 mt-0.5">
          <span className="text-xs text-destructive font-medium uppercase">Shortfall: {(despatched - received).toLocaleString()} L</span>
          {Number(sale.litersReturned || 0) > 0 && (
            <span className="text-xs text-blue-600 font-medium uppercase">({Number(sale.litersReturned).toLocaleString()} L in Truck)</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Distribution tab: each drop, what arrived, and the waybill. */
export function TransportDistributionTab({ deliveries }: { deliveries: TripDeliveryRow[] }) {
  const totals = distributionTotals(deliveries);
  return (
    <>
      <div className="mb-2">
        <h3 className="font-semibold text-lg">Distribution & Sales</h3>
        <p className="text-sm text-muted-foreground">Recorded sales and fuel distributed to stations or external clients.</p>
      </div>
      <div className="border rounded-2xl overflow-hidden bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/50 bg-muted/50">
              <th className={`text-left ${TH}`}>Date</th>
              <th className={`text-left ${TH}`}>Recipient</th>
              <th className={`text-right ${TH}`}>Despatched</th>
              <th className={`text-right ${TH}`}>Received</th>
              <th className={`text-right ${TH}`}>Price/L (₦)</th>
              <th className={`text-right ${TH}`}>Transport Cost</th>
              <th className={`text-right ${TH}`}>Print</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-muted-foreground">No sales/distribution recorded for this trip.</td>
              </tr>
            ) : (
              deliveries.map((sale) => (
                <tr key={sale.id} className={ROW}>
                  <td className="py-3 px-4 text-foreground/90 whitespace-nowrap">{formatDate(sale.createdAt)}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-foreground">{sale.customer?.name ?? sale.station?.name ?? "Unknown"}</div>
                    <div className="text-xs text-muted-foreground uppercase">{sale.customer ? "EXTERNAL CLIENT" : "OWNED STATION"}</div>
                  </td>
                  <td className="text-right py-3 px-4 text-foreground/90 font-medium">{Number(sale.litersDespatched || sale.litersSold).toLocaleString()} L</td>
                  <td className="text-right py-3 px-4"><ReceivedCell sale={sale} /></td>
                  <td className="text-right py-3 px-4 text-foreground/90 font-mono text-xs">₦{Number(sale.amountPerLiter || 0).toLocaleString()}</td>
                  <td className="text-right py-3 px-4 text-foreground/90">
                    <Badge variant={sale.transportCostBorneBy === "COMPANY" ? "secondary" : "default"} className="text-xs">
                      {sale.transportCostBorneBy === "COMPANY" ? "COMPANY" : "CLIENT"}
                    </Badge>
                  </td>
                  <td className="text-right py-3 px-4">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button variant="outline" size="icon" title="Print Waybill" aria-label="Print waybill" asChild>
                        <Link href={`/admin/fleet/deliveries/${sale.id}/waybill?from=transport`} target="_blank">
                          <Printer className="w-4 h-4" />
                        </Link>
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
          {deliveries.length > 0 ? (
            <tfoot>
              <tr className={FOOT}>
                <td colSpan={2} className="text-right py-3 px-4 text-foreground">Total:</td>
                <td className="text-right py-3 px-4 text-foreground">{totals.despatched.toLocaleString()} L</td>
                <td className="text-right py-3 px-4 text-emerald-600 dark:text-emerald-500">{totals.received.toLocaleString()} L</td>
                <td></td>
                <td></td>
                <td></td>
              </tr>
              {totals.variance > 0 ? (
                <tr className="bg-destructive/5 border-t border-destructive/20 font-bold text-destructive">
                  <td colSpan={3} className="text-right py-3 px-4 uppercase text-xs tracking-wider">Total Variance / Shortage:</td>
                  <td className="text-right py-3 px-4">{totals.variance.toLocaleString()} L</td>
                  <td colSpan={3}></td>
                </tr>
              ) : null}
            </tfoot>
          ) : null}
        </table>
      </div>
    </>
  );
}

/** Loss Logs tab. Logging and deleting are client islands; the rest is static. */
export function TransportLossesTab({
  transportId,
  lossLogs,
  canEdit,
  loggedLostVolume,
  loggedLossExpenses,
  limits,
}: {
  transportId: string;
  lossLogs: TripLossLog[];
  canEdit: boolean;
  loggedLostVolume: number;
  loggedLossExpenses: number;
  limits: IncidentLimits;
}) {
  return (
    <>
      <Heading
        title="Loss Logs"
        description="Product lost in transit. Log it as an accident and describe what happened in the note. Truck repairs belong in Payments & Expenses."
        action={canEdit ? <LogIncidentButton transportId={transportId} limits={limits} /> : null}
      />
      {lossLogs.length === 0 ? (
        <EmptyState icon={AlertTriangle} title="No product losses recorded for this trip." className="bg-card rounded-2xl border-solid py-12" />
      ) : (
        <div className="border rounded-2xl overflow-hidden bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/50 bg-muted/50">
                <th className={`text-left ${TH}`}>Date</th>
                <th className={`text-left ${TH}`}>Incident</th>
                <th className={`text-left ${TH}`}>Notes</th>
                <th className={`text-right ${TH}`}>Lost (L)</th>
                <th className={`text-right ${TH}`}>Expenses (₦)</th>
                {canEdit && <th className={`text-right ${TH} w-16`}>Action</th>}
              </tr>
            </thead>
            <tbody>
              {lossLogs.map((log) => (
                <tr key={log.id} className={ROW}>
                  <td className="py-3 px-4 text-foreground/90 whitespace-nowrap">{formatDate(log.createdAt)}</td>
                  <td className="py-3 px-4"><div className="font-medium text-foreground">{getLossTypeLabel(log.lossType)}</div></td>
                  <td className="py-3 px-4 text-foreground/90 max-w-[280px] truncate" title={log.comment || ""}>{log.comment || "—"}</td>
                  <td className="text-right py-3 px-4 text-destructive font-medium">{Number(log.lostQuantity || 0).toLocaleString()} L</td>
                  <td className="text-right py-3 px-4 font-medium font-mono text-destructive">{Number(log.expensesIncurred || 0).toLocaleString()}</td>
                  {canEdit && (
                    <td className="text-right py-3 px-4"><DeleteLossLogButton transportId={transportId} log={log} /></td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={FOOT}>
                <td colSpan={3} className="text-right py-3 px-4 text-foreground">Total product loss:</td>
                <td className="text-right py-3 px-4 text-destructive">{loggedLostVolume.toLocaleString()} L</td>
                <td className="text-right py-3 px-4 text-destructive font-mono text-base">₦{loggedLossExpenses.toLocaleString()}</td>
                {canEdit && <td className="py-3 px-4" />}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

/** Payments & Expenses tab: money paid out against this trip. */
export function TransportPaymentsTab({ transport }: { transport: TripRecord }) {
  const transactions = transport.transactions || [];
  const total = transactions.reduce((sum, txn) => sum + Number(txn.amount || 0), 0);
  return (
    <>
      <Heading title="Payments & Expenses" description="Outgoing payments for fleet-related expenses and transport fees." />
      {transactions.length === 0 ? (
        <EmptyState icon={AlertTriangle} title="No payments or expenses recorded for this trip." className="bg-card rounded-2xl border-solid py-12" />
      ) : (
        <div className="border rounded-2xl overflow-hidden bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/50 bg-muted/50">
                <th className={`text-left ${TH}`}>Date</th>
                <th className={`text-left ${TH}`}>Category</th>
                <th className={`text-left ${TH}`}>Fee Leg</th>
                <th className={`text-left ${TH}`}>Description</th>
                <th className={`text-left ${TH}`}>Method & Ref</th>
                <th className={`text-right ${TH}`}>Receipt</th>
                <th className={`text-right ${TH}`}>Amount (₦)</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((txn, idx) => (
                <tr key={txn.id || idx} className={ROW}>
                  <td className="py-3 px-4 text-foreground/90 whitespace-nowrap">{formatDate(txn.createdAt)}</td>
                  <td className="py-3 px-4"><div className="font-medium text-foreground">{transactionCategoryLabel(txn.category)}</div></td>
                  <td className="py-3 px-4 text-foreground/90 text-xs">
                    {txn.category === "TRANSPORT_PAYMENT" ? transactionFeeLegLabel(txn, transport) : "—"}
                  </td>
                  <td className="py-3 px-4 text-foreground/90 max-w-[200px] truncate" title={txn.description || ""}>{txn.description || "—"}</td>
                  <td className="py-3 px-4">
                    <div className="text-foreground/90">{txn.paymentMethod || "N/A"}</div>
                    {txn.reference && <div className="text-xs text-muted-foreground uppercase mt-0.5">{txn.reference}</div>}
                  </td>
                  <td className="text-right py-3 px-4">
                    {txn.receiptUrl ? (
                      <FilePreviewButton
                        fileUrl={txn.receiptUrl}
                        fileName={`Payment Receipt - ${txn.reference || txn.id.substring(0, 8).toUpperCase()}`}
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs font-medium text-primary hover:underline"
                        label="View"
                      />
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="text-right py-3 px-4 font-medium font-mono text-destructive">{Number(txn.amount).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={FOOT}>
                <td colSpan={6} className="text-right py-3 px-4 text-foreground">Total Payments & Expenses:</td>
                <td className="text-right py-3 px-4 text-destructive font-mono text-base">₦{total.toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}
