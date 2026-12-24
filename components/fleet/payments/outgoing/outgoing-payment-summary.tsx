import { cn } from "@/lib/utils";
import type { FeeLegBreakdown } from "@/lib/fleet/transport-fees";
import {
  CATEGORY_TITLES,
  naira,
  tripOrderLabel,
  tripTransporterName,
  tripTruckLabel,
  type ExpenseCategory,
  type MetaBankAccount,
  type MetaOrder,
  type MetaSupplier,
  type MetaTransport,
} from "./outgoing-payment-helpers";

function SummaryRow({ label, value, emphasis, subtle }: { label: string; value: string; emphasis?: boolean; subtle?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm border-b border-border/60 last:border-b-0">
      <span className={cn("text-muted-foreground", subtle && "opacity-60")}>{label}</span>
      <span className={cn("font-medium text-right truncate max-w-[60%]", emphasis && "font-semibold", subtle && "opacity-60")}>{value}</span>
    </div>
  );
}

function TripRows({ t }: { t: MetaTransport }) {
  return (
    <>
      <SummaryRow label="Trip / Order" value={tripOrderLabel(t)} />
      <SummaryRow label="Transporter" value={tripTransporterName(t)} />
      <SummaryRow label="Truck" value={tripTruckLabel(t)} />
      <SummaryRow label="Destination" value={t.destination || "Direct"} />
    </>
  );
}

function SupplierRows({ supplier, order }: { supplier: MetaSupplier | null | undefined; order: MetaOrder | null | undefined }) {
  return (
    <>
      <SummaryRow label="Supplier" value={supplier?.name || "—"} />
      <SummaryRow label="Order" value={order ? order.reference || order.id.slice(0, 8) : "Advance / no order"} />
      {order ? (
        <>
          <SummaryRow label="Billable volume" value={`${Number(order.billableLiters ?? order.litersOrdered).toLocaleString()} L`} />
          {Number(order.hasReceipt ? order.litersReceived : 0) > 0 ? (
            <SummaryRow label="Received so far" value={`${Number(order.litersReceived).toLocaleString()} L`} />
          ) : null}
          {Number(order.supplierShortageLiters || 0) > 0 ? (
            <SummaryRow label="Shortage" value={`${Number(order.supplierShortageLiters).toLocaleString()} L`} />
          ) : null}
          <SummaryRow label="Total payable" value={naira(order.totalPayable)} />
          <SummaryRow label="Remaining" value={naira(order.balance)} emphasis />
        </>
      ) : (
        <SummaryRow label="Deposit balance" value={naira(supplier?.depositBalance)} />
      )}
    </>
  );
}

function Hint({ title, text }: { title: string | undefined; text: string }) {
  return (
    <div className="px-4 py-6 text-center">
      <p className="text-sm text-muted-foreground font-medium">{title}</p>
      <p className="text-xs text-muted-foreground/70 mt-1">{text}</p>
    </div>
  );
}

/** The sticky "Payment Summary" panel beside the form. */
export function OutgoingPaymentSummary({
  category,
  amount,
  paymentMethod,
  transport,
  feeBreakdown,
  legRemaining,
  supplier,
  supplierOrder,
  bank,
}: {
  category: ExpenseCategory | "";
  amount: string;
  paymentMethod: string;
  transport: MetaTransport | null | undefined;
  feeBreakdown: FeeLegBreakdown[];
  /** Still to pay on the chosen fee leg; null until a leg is chosen. */
  legRemaining: number | null;
  supplier: MetaSupplier | null | undefined;
  supplierOrder: MetaOrder | null | undefined;
  bank: MetaBankAccount | null | undefined;
}) {
  return (
    <div className="sticky top-6 rounded-lg border border-border/60 bg-card overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/60">
        <h3 className="font-medium text-sm">Payment Summary</h3>
        {Number(amount) > 0 && <span className="text-sm font-semibold tabular-nums">₦{Number(amount).toLocaleString()}</span>}
      </div>

      <div>
        {transport && category === "TRANSPORT_FEE" ? (
          <>
            <TripRows t={transport} />
            <div className="px-4 py-2 bg-muted/30 border-y border-border/60">
              <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Fee Breakdown</span>
            </div>
            {feeBreakdown.map((row) => (
              <SummaryRow
                key={`${row.feeLeg}-${row.deliveryId || "default"}`}
                label={row.label}
                value={`₦${row.paid.toLocaleString()} / ₦${row.expected.toLocaleString()}`}
                subtle={row.status === "not_applicable"}
              />
            ))}
            {legRemaining !== null && <SummaryRow label="Remaining for leg" value={`₦${legRemaining.toLocaleString()}`} emphasis />}
          </>
        ) : transport ? (
          <TripRows t={transport} />
        ) : category === "SUPPLIER_PAYMENT" ? (
          <SupplierRows supplier={supplier} order={supplierOrder} />
        ) : category ? (
          <Hint title={CATEGORY_TITLES[category].title} text="Fill in the financial details to complete this payment." />
        ) : (
          <Hint title="No Category Selected" text="Choose an expense category to see relevant payment details here." />
        )}

        {(paymentMethod || bank) && (
          <>
            <SummaryRow label="Method" value={paymentMethod.replace(/_/g, " ")} />
            {bank && <SummaryRow label="From Account" value={bank.bankName} />}
          </>
        )}
      </div>
    </div>
  );
}
