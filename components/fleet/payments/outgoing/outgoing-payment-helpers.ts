/**
 * UX-008: the outgoing-payment form's rules and labels, as plain functions so
 * the form stays small and tests can pin the behaviour. Display and request
 * shaping only: the payment API re-checks amounts and balances.
 */
import type { TransportFeeLeg } from "@/lib/generated/prisma/client";
import {
  getAvailableFeeLegs,
  type TransportFeeDelivery,
  type TransportFeeTransaction,
  type TransportFeeTransport,
} from "@/lib/fleet/transport-fees";

type Num = number | string | null | undefined;

export type ExpenseCategory = "PERSONAL_EXPENSE" | "FLEET_EXPENSE" | "SUPPLIER_PAYMENT" | "TRANSPORT_FEE";

export type MetaDelivery = TransportFeeDelivery;

export type MetaTransport = TransportFeeTransport & {
  transactions?: TransportFeeTransaction[];
  orderId?: string | null;
  transporterId?: string | null;
  truckId?: string | null;
  isOneTime?: boolean | null;
  oneTimeTransporterName?: string | null;
  oneTimeTruckPlate?: string | null;
  transporter?: { name?: string | null } | null;
  truck?: { plateNumber?: string | null; name?: string | null } | null;
  order?: { reference?: string | null; supplier?: string | null; sourceDepot?: string | null } | null;
};

export type MetaOrder = {
  id: string;
  reference?: string | null;
  supplier?: string | null;
  supplierId?: string | null;
  balance?: Num;
  paymentPaid?: Num;
  billableLiters?: Num;
  litersOrdered?: Num;
  litersReceived?: Num;
  hasReceipt?: boolean | null;
  supplierShortageLiters?: Num;
  shortageAmount?: Num;
  totalPayable?: Num;
};

export type MetaSupplier = { id: string; name: string; depositBalance?: Num };
export type MetaBankAccount = { id: string; bankName: string; accountName?: string | null; accountNumber?: string | null };
export type MetaTransporter = { id: string; name: string };
export type MetaTruck = { id: string; name: string; truckNumber?: string | null; plateNumber?: string | null };

/** What GET /api/tenant/fleet/payments/metadata returns, as the form reads it. */
export type PaymentMetadata = {
  originToDepotFee?: number;
  transports?: MetaTransport[];
  orders?: MetaOrder[];
  suppliers?: MetaSupplier[];
  bankAccounts?: MetaBankAccount[];
  transporters?: MetaTransporter[];
  trucks?: MetaTruck[];
};

export type OutgoingFormData = {
  amount: string;
  description: string;
  paymentMethod: string;
  reference: string;
  receiptUrl: string;
  transporterId: string;
  truckId: string;
  orderId: string;
  transportId: string;
  bankAccountId: string;
  supplierId: string;
  supplierOrderId: string;
  paymentType: string;
  /** FLT-001: pay more than the order owes, on purpose (the API refuses it otherwise with 409 order_overpaid). */
  prepayment?: boolean;
};

/** FLT-001: how much a supplier payment goes above the order's balance (0 when it doesn't). */
export function supplierPrepaidAbove(form: Pick<OutgoingFormData, "amount">, order: { balance?: unknown } | null | undefined) {
  if (!order) return 0;
  return Math.max(0, Math.round((Number(form.amount) - Number(order.balance ?? 0)) * 100) / 100);
}

export type SetFormData = (next: OutgoingFormData | ((prev: OutgoingFormData) => OutgoingFormData)) => void;

export const CATEGORY_TITLES: Record<ExpenseCategory, { title: string; description: string }> = {
  PERSONAL_EXPENSE: { title: "Personal / Administrative", description: "Office supplies, admin costs, and other non-fleet expenses." },
  FLEET_EXPENSE: { title: "Fleet-Related Expense", description: "Fuel, maintenance, tickets, or other trip-related costs." },
  SUPPLIER_PAYMENT: { title: "Supplier Payment", description: "Pay a product supplier for fleet orders or advance deposit." },
  TRANSPORT_FEE: { title: "Transport Fee Payment", description: "Payout to a transporter for a completed delivery leg." },
};

export const naira = (v: Num) => `₦${Number(v || 0).toLocaleString()}`;

export function orderHasSupplierBalance(order: { balance?: unknown } | null | undefined) {
  return Number(order?.balance ?? 0) > 0.001;
}

export function transportHasUnpaidFeeLegs(transport: MetaTransport, originToDepotFee: number) {
  return getAvailableFeeLegs(transport, transport.transactions || [], { originToDepotFee }).length > 0;
}

/** The payment type that fits the amount against the order's balance. */
export function inferSupplierPaymentType(order: MetaOrder | null, amount: string, currentType?: string) {
  if (!order) return "ADVANCE_DEPOSIT";
  const outstanding = Number(order.balance || 0);
  const alreadyPaid = Number(order.paymentPaid || 0);
  const amt = Number(amount);
  if (amt <= 0) {
    if (currentType === "PART_PAYMENT") return "PART_PAYMENT";
    if (currentType === "ADVANCE_DEPOSIT") return "ADVANCE_DEPOSIT";
  }
  if (amt > 0 && amt < outstanding) return "PART_PAYMENT";
  if (alreadyPaid > 0 && amt >= outstanding) return "DEBT_CLEARANCE";
  if (amt >= outstanding && outstanding > 0) return "FULL_SETTLEMENT";
  if (alreadyPaid > 0) return "DEBT_CLEARANCE";
  return "FULL_SETTLEMENT";
}

export function isSupplierFullPaymentType(paymentType: string) {
  return paymentType === "FULL_SETTLEMENT" || paymentType === "DEBT_CLEARANCE";
}

/** The order's balance as the amount field's text, or "" when nothing is due. */
export function supplierOrderBalanceAmount(order: { balance?: unknown } | null | undefined) {
  const balance = Number(order?.balance ?? 0);
  return balance > 0 ? String(balance) : "";
}

/** Orders with money still due, for the chosen supplier (matched by id or by name on older orders). */
export function supplierOrdersFor(metadata: PaymentMetadata | null | undefined, supplierId: string): MetaOrder[] {
  const supplierName = metadata?.suppliers?.find((s) => s.id === supplierId)?.name;
  return (metadata?.orders || []).filter(
    (o) => orderHasSupplierBalance(o) && (!supplierId || o.supplierId === supplierId || supplierName === o.supplier)
  );
}

export function getDeliveryVolumeAndFee(d: MetaDelivery | null | undefined) {
  const name = d?.station?.name || d?.customer?.name || "Secondary stop";
  const liters = Number(d?.litersReceived ?? d?.litersDespatched ?? 0);
  const amount = Number(d?.transportCost || 0) > 0 ? Number(d!.transportCost) : liters * Number(d?.transportRate || 0);
  return { name, liters, amount };
}

/** "12,000 L • ₦60,000", leaving out whichever is zero. */
export function formatVolumeAndFee(liters: number, amount: number) {
  const parts: string[] = [];
  if (liters > 0) parts.push(`${liters.toLocaleString()} L`);
  if (amount > 0) parts.push(`₦${amount.toLocaleString()}`);
  return parts.join(" • ");
}

export function tripTransporterName(t: MetaTransport) {
  return (t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name) || t.oneTimeTransporterName || t.transporter?.name || "Ad-hoc Transporter";
}

export function tripTruckLabel(t: MetaTransport) {
  return (
    (t.isOneTime ? t.oneTimeTruckPlate : t.truck?.plateNumber || t.truck?.name) ||
    t.oneTimeTruckPlate ||
    t.truck?.plateNumber ||
    t.truck?.name ||
    "Unassigned Truck"
  );
}

/** "Order ABC-12" / "Order #1a2b3c4d" / "Trip #…" for the summary panel. */
export function tripOrderLabel(t: MetaTransport) {
  return t.order?.reference || (t.orderId ? `Order #${t.orderId.slice(0, 8)}` : `Trip #${t.id.slice(0, 8)}`);
}

export function getTransportLabelParts(t: MetaTransport | null | undefined) {
  if (!t) return { ref: "", transporter: "", truck: "", destination: "", volume: "" };
  const first = t.deliveries?.[0];
  const ref =
    t.order?.reference ||
    (t.order?.supplier ? `Supplier: ${t.order.supplier}` : "") ||
    (t.orderId ? `Order #${t.orderId.slice(0, 8)}` : "") ||
    (first?.station?.name ? `To: ${first.station.name}` : "") ||
    (first?.customer?.name ? `To: ${first.customer.name}` : "") ||
    `Trip #${t.id?.slice(0, 8) || "N/A"}`;
  const destination = t.destination || first?.station?.name || first?.customer?.name || "Direct";
  const volume = Number(t.litersCarried || 0) > 0 ? `${Number(t.litersCarried).toLocaleString()} L` : "";
  return { ref, transporter: tripTransporterName(t), truck: tripTruckLabel(t), destination, volume };
}

/** The key that tells two "primary to subsequent" legs apart by their drop. */
export function feeLegKey(feeLeg: TransportFeeLeg | "", deliveryId?: string | null) {
  if (!feeLeg) return "";
  return deliveryId ? `${feeLeg}:${deliveryId}` : feeLeg;
}

/** The selected-leg key, as the form keeps it ("FULL_TRIP" or "PRIMARY_TO_SUBSEQUENT:<drop>"). */
export function feeLegSelectionKey(feeLeg: TransportFeeLeg | "", deliveryId: string) {
  return feeLegKey(feeLeg, feeLeg === "PRIMARY_TO_SUBSEQUENT" ? deliveryId : null);
}

type Selection = {
  category: ExpenseCategory | "";
  feeLeg: TransportFeeLeg | "";
  supplierOrder: MetaOrder | null | undefined;
  supplier: MetaSupplier | null | undefined;
};

/** First reason the form cannot go to the confirm step, or null. */
export function outgoingPaymentError(form: OutgoingFormData, sel: Selection): string | null {
  if (!sel.category) return "Please select an expense category.";
  if (sel.category === "TRANSPORT_FEE" && !sel.feeLeg) return "Select a transport fee leg.";
  if (sel.category === "SUPPLIER_PAYMENT") {
    const amount = Number(form.amount);
    if (!form.supplierId) return "Select a supplier.";
    if (!form.amount || amount <= 0) return "Enter a valid amount.";
    if (sel.supplierOrder && amount > Number(sel.supplierOrder.balance || 0) && !form.prepayment) {
      return `Amount cannot exceed remaining ₦${Number(sel.supplierOrder.balance).toLocaleString()}. Tick "Prepayment" to pay more on purpose.`;
    }
    if (form.paymentMethod === "DEPOSIT" && sel.supplier && amount > Number(sel.supplier.depositBalance || 0)) {
      return "Insufficient supplier deposit balance.";
    }
  }
  return null;
}

/** Which endpoint to call and with what body, per category. */
export function buildOutgoingRequest(
  form: OutgoingFormData,
  category: ExpenseCategory,
  trip: { feeLeg: TransportFeeLeg | ""; deliveryId: string; transport: MetaTransport | null | undefined }
): { endpoint: string; payload: Record<string, unknown> } {
  const amount = Number(form.amount);
  if (category === "SUPPLIER_PAYMENT") {
    return {
      endpoint: "/api/tenant/fleet/payments/outflow/supplier",
      payload: {
        supplierId: form.supplierId,
        orderId: form.supplierOrderId === "none" ? undefined : form.supplierOrderId,
        amount,
        paymentType: form.paymentType,
        paymentMethod: form.paymentMethod,
        reference: form.reference || undefined,
        receiptUrl: form.receiptUrl || undefined,
        description: form.description || undefined,
        // Cash and supplier deposit do not leave a bank account.
        bankAccountId: form.paymentMethod !== "CASH" && form.paymentMethod !== "DEPOSIT" ? form.bankAccountId : undefined,
        // FLT-001: only sent for an order payment the person marked as a prepayment.
        ...(form.prepayment && form.supplierOrderId !== "none" ? { prepayment: true } : {}),
      },
    };
  }
  if (category === "TRANSPORT_FEE") {
    return {
      endpoint: "/api/tenant/fleet/payments/outflow/transport",
      payload: {
        transportId: form.transportId,
        transporterId: form.transporterId || trip.transport?.transporterId || undefined,
        amount,
        feeLeg: trip.feeLeg,
        deliveryId: trip.feeLeg === "PRIMARY_TO_SUBSEQUENT" ? trip.deliveryId || trip.transport?.deliveries?.[0]?.id || null : null,
        paymentMethod: form.paymentMethod,
        reference: form.reference || undefined,
        receiptUrl: form.receiptUrl || undefined,
        description: form.description || undefined,
        bankAccountId: form.paymentMethod !== "CASH" ? form.bankAccountId : undefined,
      },
    };
  }
  const payload: Record<string, unknown> = {
    amount,
    description: form.description,
    paymentMethod: form.paymentMethod,
    reference: form.reference,
    receiptUrl: form.receiptUrl,
    bankAccountId: form.paymentMethod !== "CASH" ? form.bankAccountId : undefined,
    expenseType: category === "PERSONAL_EXPENSE" ? "PERSONAL" : "FLEET",
  };
  if (category === "FLEET_EXPENSE") {
    payload.transporterId = form.transporterId || undefined;
    payload.truckId = form.truckId || undefined;
    payload.orderId = form.orderId || undefined;
    payload.transportId = form.transportId || undefined;
  }
  return { endpoint: "/api/tenant/fleet/payments/outflow/expense", payload };
}

export type SummaryRowData = { label: string; value: string; emphasis?: boolean };

/** The rows of the "Confirm outgoing payment" dialog. */
export function buildConfirmRows(
  form: OutgoingFormData,
  sel: Selection & {
    transport: MetaTransport | null | undefined;
    transporter: MetaTransporter | null | undefined;
    bank: MetaBankAccount | null | undefined;
    paymentTypeLabel: string;
    feeLegLabel: string | undefined;
  }
): SummaryRowData[] {
  const order = sel.supplierOrder;
  const rows: SummaryRowData[] = [{ label: "Category", value: sel.category ? CATEGORY_TITLES[sel.category].title : "—", emphasis: true }];
  if (sel.category === "SUPPLIER_PAYMENT") {
    rows.push(
      { label: "Supplier", value: sel.supplier?.name || "—" },
      { label: "Order", value: order?.reference || "Advance / no order" },
      { label: "Payment type", value: sel.paymentTypeLabel }
    );
    if (order) {
      rows.push({ label: "Billable volume", value: `${Number(order.billableLiters ?? order.litersOrdered).toLocaleString()} L` });
      if (Number(order.supplierShortageLiters || 0) > 0) {
        rows.push({
          label: "Shortage",
          value: `${Number(order.supplierShortageLiters).toLocaleString()} L (−${naira(order.shortageAmount)})`,
        });
      }
      rows.push({ label: "Outstanding", value: naira(order.balance), emphasis: true });
      const above = form.prepayment ? supplierPrepaidAbove(form, order) : 0;
      if (above > 0) rows.push({ label: "Prepayment above the balance", value: naira(above) });
    }
  }
  if (sel.category === "TRANSPORT_FEE") {
    rows.push(
      { label: "Transport Trip", value: sel.transport?.order?.reference || sel.transport?.destination || "—" },
      { label: "Fee Leg", value: sel.feeLegLabel || "—" }
    );
  }
  if (sel.transporter) rows.push({ label: "Transporter", value: sel.transporter.name });
  rows.push({ label: "Payment Method", value: form.paymentMethod.replace(/_/g, " ") });
  if (sel.bank) rows.push({ label: "Paying From", value: `${sel.bank.bankName}${sel.bank.accountName ? " • " + sel.bank.accountName : ""}` });
  if (form.reference) rows.push({ label: "Reference", value: form.reference });
  if (form.description) rows.push({ label: "Description", value: form.description });
  return rows;
}
