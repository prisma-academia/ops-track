"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, ArrowUpRight as ArrowUpRight01Icon, Loader2, Save } from "lucide-react";
import type { TransportFeeLeg } from "@/lib/generated/prisma/client";
import { cn } from "@/lib/utils";
import { apiPost } from "@/lib/client/api";
import { getAvailableFeeLegs, getFeeLegBreakdown, getRemainingForLeg } from "@/lib/fleet/transport-fees";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AppIcon } from "@/components/ui/app-icon";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { PAYMENT_TYPE_OPTIONS } from "@/components/fleet/payments/payment-method-options";
import { PaymentConfirmDialog } from "@/components/fleet/payments/payment-dialogs";
import { CategoryPicker } from "./outgoing/category-picker";
import { SupplierPaymentFields } from "./outgoing/supplier-payment-fields";
import { SupplierWhtField, whtOn, type WhtRuleOption } from "./outgoing/supplier-wht-field";
import { FeeLegField, TransportTripField } from "./outgoing/trip-fields";
import { TripPartyFields } from "./outgoing/trip-party-fields";
import { PaymentMethodFields } from "./outgoing/payment-method-fields";
import { ReceiptUploadField } from "./outgoing/receipt-upload-field";
import { OutgoingPaymentSummary } from "./outgoing/outgoing-payment-summary";
import {
  buildConfirmRows,
  buildOutgoingRequest,
  feeLegKey,
  feeLegSelectionKey,
  inferSupplierPaymentType,
  isSupplierFullPaymentType,
  orderHasSupplierBalance,
  outgoingPaymentError,
  supplierOrderBalanceAmount,
  supplierOrdersFor,
  transportHasUnpaidFeeLegs,
  type ExpenseCategory,
  type OutgoingFormData,
  type PaymentMetadata,
} from "./outgoing/outgoing-payment-helpers";

export type OutgoingPaymentSupplierLink = {
  supplierId: string;
  supplierOrderId?: string;
};

/**
 * Log an outgoing payment (UX-008: split into the field groups under
 * ./outgoing). This file keeps the form state, the effects that keep it
 * consistent, and the submit.
 */
export default function OutgoingPaymentForm({
  metadata,
  loading,
  initialSupplierLink,
}: {
  metadata: PaymentMetadata | null;
  loading: boolean;
  initialSupplierLink?: OutgoingPaymentSupplierLink;
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory | "">(initialSupplierLink?.supplierId ? "SUPPLIER_PAYMENT" : "");
  const [categoryFormLoading, setCategoryFormLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feeLeg, setFeeLeg] = useState<TransportFeeLeg | "">("");
  const [deliveryId, setDeliveryId] = useState("");
  // FIN-011: WHT withheld from a supplier payment.
  const [whtRuleId, setWhtRuleId] = useState("");
  const [whtRule, setWhtRule] = useState<WhtRuleOption | null>(null);
  const [formData, setFormData] = useState<OutgoingFormData>({
    amount: "",
    description: "",
    paymentMethod: "BANK_TRANSFER",
    reference: "",
    receiptUrl: "",
    transporterId: "",
    truckId: "",
    orderId: "",
    transportId: "",
    bankAccountId: "",
    supplierId: initialSupplierLink?.supplierId ?? "",
    supplierOrderId: initialSupplierLink?.supplierOrderId || "none",
    paymentType: "ADVANCE_DEPOSIT",
    prepayment: false,
  });

  const originToDepotFee = metadata?.originToDepotFee ?? 0;
  const selectionKey = feeLegSelectionKey(feeLeg, deliveryId);
  const selectedTransport = formData.transportId ? metadata?.transports?.find((t) => t.id === formData.transportId) : null;
  const isTripFee = Boolean(selectedTransport) && category === "TRANSPORT_FEE";
  const availableFeeLegs = isTripFee ? getAvailableFeeLegs(selectedTransport!, selectedTransport!.transactions || [], { originToDepotFee }) : [];
  const feeBreakdown = isTripFee ? getFeeLegBreakdown(selectedTransport!, selectedTransport!.transactions || [], { originToDepotFee }) : [];

  const hasPrefilledTransporter = Boolean(formData.transportId && (formData.transporterId || selectedTransport?.oneTimeTransporterName));
  const hasPrefilledTruck = Boolean(formData.transportId && (formData.truckId || selectedTransport?.oneTimeTruckPlate));
  const hasPrefilledOrder = Boolean(formData.transportId && formData.orderId);

  const supplierOrders = supplierOrdersFor(metadata, formData.supplierId);
  const transportTripOptions =
    category === "TRANSPORT_FEE"
      ? (metadata?.transports || []).filter((t) => transportHasUnpaidFeeLegs(t, originToDepotFee))
      : metadata?.transports || [];
  const selectedSupplierOrder =
    formData.supplierOrderId && formData.supplierOrderId !== "none" ? metadata?.orders?.find((o) => o.id === formData.supplierOrderId) : null;
  const selectedSupplier = metadata?.suppliers?.find((s) => s.id === formData.supplierId);

  // A chosen trip fills in its transporter, truck and order.
  useEffect(() => {
    if ((category === "TRANSPORT_FEE" || category === "FLEET_EXPENSE") && formData.transportId && metadata?.transports) {
      const t = metadata.transports.find((x) => x.id === formData.transportId);
      if (t) {
        setFormData((prev) => ({
          ...prev,
          transporterId: t.transporterId || prev.transporterId,
          truckId: t.truckId || prev.truckId,
          orderId: t.orderId || prev.orderId,
        }));
      }
    }
  }, [category, formData.transportId, metadata]);

  // The payment type follows the amount against the order's balance.
  useEffect(() => {
    if (category !== "SUPPLIER_PAYMENT") return;
    setFormData((prev) => {
      const order = prev.supplierOrderId && prev.supplierOrderId !== "none" ? metadata?.orders?.find((o) => o.id === prev.supplierOrderId) ?? null : null;
      const nextType = inferSupplierPaymentType(order, prev.amount, prev.paymentType);
      return prev.paymentType === nextType ? prev : { ...prev, paymentType: nextType };
    });
  }, [category, formData.supplierOrderId, formData.amount, metadata?.orders, selectedSupplierOrder]);

  // A full settlement pays the whole balance.
  useEffect(() => {
    if (category !== "SUPPLIER_PAYMENT") return;
    if (!selectedSupplierOrder || !isSupplierFullPaymentType(formData.paymentType)) return;
    const nextAmount = supplierOrderBalanceAmount(selectedSupplierOrder);
    if (!nextAmount) return;
    // FLT-001: a prepayment deliberately pays more than the balance; keep the amount typed.
    setFormData((prev) => (prev.amount === nextAmount || (prev.prepayment && Number(prev.amount) > Number(nextAmount)) ? prev : { ...prev, amount: nextAmount }));
  }, [category, formData.paymentType, formData.supplierOrderId, selectedSupplierOrder]);

  // An order with nothing left to pay falls back to an advance.
  useEffect(() => {
    if (!metadata || category !== "SUPPLIER_PAYMENT" || formData.supplierOrderId === "none") return;
    const order = metadata.orders?.find((o) => o.id === formData.supplierOrderId);
    if (order && !orderHasSupplierBalance(order)) setFormData((prev) => ({ ...prev, supplierOrderId: "none" }));
  }, [category, formData.supplierOrderId, metadata]);

  // A trip with every fee leg paid cannot take a transport-fee payment.
  useEffect(() => {
    if (!metadata || category !== "TRANSPORT_FEE" || !formData.transportId) return;
    const transport = metadata.transports?.find((t) => t.id === formData.transportId);
    if (!transport || !transportHasUnpaidFeeLegs(transport, originToDepotFee)) {
      setFormData((prev) => ({ ...prev, transportId: "", transporterId: "", truckId: "", orderId: "", amount: "" }));
      setFeeLeg("");
      setDeliveryId("");
    }
  }, [category, formData.transportId, metadata, originToDepotFee]);

  // A short pause after picking a category, so the form does not flash in half-filled.
  useEffect(() => {
    if (!category) {
      setCategoryFormLoading(false);
      return;
    }
    if (loading) return;
    const timer = window.setTimeout(() => setCategoryFormLoading(false), 400);
    return () => window.clearTimeout(timer);
  }, [category, loading]);

  const showPaymentForm = Boolean(category) && !categoryFormLoading && !loading;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const problem = outgoingPaymentError(formData, { category, feeLeg, supplierOrder: selectedSupplierOrder, supplier: selectedSupplier });
    if (problem) {
      toast.error(problem);
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    if (!category) return;
    setSubmitting(true);
    try {
      const { endpoint, payload } = buildOutgoingRequest(formData, category, { feeLeg, deliveryId, transport: selectedTransport });
      const res = await apiPost(endpoint, category === "SUPPLIER_PAYMENT" && whtRuleId && formData.paymentMethod !== "DEPOSIT" ? { ...payload, whtRuleId } : payload);
      setConfirmOpen(false);
      if (!res.error) {
        toast.success("Payment recorded", { description: `₦${Number(formData.amount).toLocaleString()} has been logged successfully.` });
        router.push("/admin/finance/payments");
        return;
      }
      toast.error(res.error?.message || "Failed to record payment. Please try again.");
    } catch (e) {
      console.error(e);
      setConfirmOpen(false);
      toast.error("Something went wrong while recording this payment.");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedBank = formData.bankAccountId ? metadata?.bankAccounts?.find((a) => a.id === formData.bankAccountId) : null;
  const selectedTransporter = formData.transporterId ? metadata?.transporters?.find((t) => t.id === formData.transporterId) : null;
  const confirmRows = buildConfirmRows(formData, {
    category,
    feeLeg,
    supplierOrder: selectedSupplierOrder,
    supplier: selectedSupplier,
    transport: selectedTransport,
    transporter: selectedTransporter,
    bank: selectedBank,
    paymentTypeLabel: PAYMENT_TYPE_OPTIONS.find((p) => p.value === formData.paymentType)?.label || formData.paymentType,
    feeLegLabel: availableFeeLegs.find((l) => feeLegKey(l.feeLeg, l.deliveryId) === selectionKey)?.label,
  });
  if (category === "SUPPLIER_PAYMENT" && whtRule && formData.paymentMethod !== "DEPOSIT") {
    const wht = whtOn(Number(formData.amount) || 0, whtRule.ratePercent);
    confirmRows.push(
      { label: `WHT withheld (${Number(whtRule.ratePercent)}%)`, value: `₦${wht.toLocaleString()}` },
      { label: "Cash paid", value: `₦${Math.max(0, (Number(formData.amount) || 0) - wht).toLocaleString()}`, emphasis: true },
    );
  }
  const legRemaining =
    isTripFee && feeLeg
      ? getRemainingForLeg(selectedTransport!, selectedTransport!.transactions || [], feeLeg, {
          deliveryId: feeLeg === "PRIMARY_TO_SUBSEQUENT" ? deliveryId || selectedTransport!.deliveries?.[0]?.id : undefined,
          originToDepotFee,
        })
      : null;
  const isTripCategory = category === "TRANSPORT_FEE" || category === "FLEET_EXPENSE";

  return (
    <>
      <div className={cn("grid grid-cols-1 gap-6", showPaymentForm && "lg:grid-cols-3")}>
        <div className={cn(showPaymentForm ? "lg:col-span-2" : "max-w-2xl")}>
          <Card className="overflow-hidden">
            <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b bg-gradient-to-r from-rose-500/12 via-rose-500/5 to-transparent border-rose-500/20">
              <div className="flex items-center gap-4">
                <Button variant="outline" size="icon" asChild className="h-10 w-10 shrink-0 border-rose-500/20 bg-background/80" aria-label="Back to payments">
                  <Link href="/admin/finance/payments">
                    <ArrowLeft className="h-4 w-4" />
                  </Link>
                </Button>
                <span
                  className="flex size-11 shrink-0 items-center justify-center rounded-full bg-background/80 text-rose-600 shadow-sm ring-1 ring-rose-500/25 dark:text-rose-400"
                  aria-hidden
                >
                  <AppIcon icon={ArrowUpRight01Icon} size={22} strokeWidth={2} />
                </span>
                <div>
                  <CardTitle className="text-xl text-rose-950 dark:text-rose-50">Log Outgoing Payment</CardTitle>
                  <CardDescription className="text-rose-900/65 dark:text-rose-100/70">
                    Record transport fee payouts and operational expenses.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <CategoryPicker
                  category={category}
                  onSelect={(value) => {
                    setCategory(value);
                    setCategoryFormLoading(true);
                  }}
                  onClear={() => {
                    setCategory("");
                    setCategoryFormLoading(false);
                  }}
                />

                {category && (categoryFormLoading || loading) && (
                  <div className="flex flex-col items-center justify-center gap-3 py-16 text-muted-foreground">
                    <Loader2 className="size-8 animate-spin" />
                    <p className="text-sm">Loading payment form…</p>
                  </div>
                )}

                {showPaymentForm && category && (
                  <form onSubmit={handleSubmit} className="space-y-6 animate-in fade-in duration-300">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {category === "SUPPLIER_PAYMENT" && (
                        <SupplierPaymentFields
                          formData={formData}
                          setFormData={setFormData}
                          suppliers={metadata?.suppliers || []}
                          supplierOrders={supplierOrders}
                          selectedSupplier={selectedSupplier}
                          selectedSupplierOrder={selectedSupplierOrder}
                        />
                      )}

                      {category === "SUPPLIER_PAYMENT" && formData.paymentMethod !== "DEPOSIT" && (
                        <SupplierWhtField
                          amount={Number(formData.amount) || 0}
                          value={whtRuleId}
                          onChange={(id, rule) => {
                            setWhtRuleId(id);
                            setWhtRule(rule);
                          }}
                        />
                      )}

                      {isTripCategory && (
                        <TransportTripField
                          category={category}
                          formData={formData}
                          setFormData={setFormData}
                          options={transportTripOptions}
                          selected={selectedTransport}
                          onTripChanged={() => {
                            setFeeLeg("");
                            setDeliveryId("");
                          }}
                        />
                      )}

                      {category === "TRANSPORT_FEE" && formData.transportId && availableFeeLegs.length > 0 && (
                        <FeeLegField
                          legs={availableFeeLegs}
                          transport={selectedTransport}
                          selectionKey={selectionKey}
                          hasTransport={Boolean(formData.transportId)}
                          onSelect={(leg, id) => {
                            setFeeLeg(leg);
                            setDeliveryId(id);
                          }}
                        />
                      )}

                      {isTripCategory && (
                        <TripPartyFields
                          isTransportFee={category === "TRANSPORT_FEE"}
                          formData={formData}
                          setFormData={setFormData}
                          transporters={metadata?.transporters || []}
                          trucks={metadata?.trucks || []}
                          orders={metadata?.orders || []}
                          showTransporter={!hasPrefilledTransporter}
                          showTruck={!hasPrefilledTruck}
                          showOrder={!hasPrefilledOrder}
                        />
                      )}

                      <PaymentMethodFields
                        formData={formData}
                        setFormData={setFormData}
                        bankAccounts={metadata?.bankAccounts || []}
                        descriptionRequired={category !== "TRANSPORT_FEE"}
                      />

                      <ReceiptUploadField
                        receiptUrl={formData.receiptUrl}
                        onReceiptUrl={(url) => setFormData((prev) => ({ ...prev, receiptUrl: url }))}
                      />
                    </div>

                    <div className="flex justify-end pt-2">
                      <Button type="submit" disabled={submitting} className="h-10 rounded-full px-6 gap-2">
                        {submitting ? (
                          <>
                            <SpinnerEllipsis />
                            <span>Saving...</span>
                          </>
                        ) : (
                          <>
                            <Save className="h-4 w-4" />
                            <span>Log Expense</span>
                          </>
                        )}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {showPaymentForm && (
          <div className="lg:col-span-1">
            <OutgoingPaymentSummary
              category={category}
              amount={formData.amount}
              paymentMethod={formData.paymentMethod}
              transport={selectedTransport}
              feeBreakdown={feeBreakdown}
              legRemaining={legRemaining}
              supplier={selectedSupplier}
              supplierOrder={selectedSupplierOrder}
              bank={selectedBank}
            />
          </div>
        )}
      </div>

      <PaymentConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={handleConfirmedSubmit}
        confirming={submitting}
        tone="destructive"
        title="Confirm outgoing payment"
        description="Please review the payment details below before it is logged."
        amountLabel={`₦${(Number(formData.amount) || 0).toLocaleString()}`}
        rows={confirmRows}
        confirmLabel="Confirm & Log Expense"
      />
    </>
  );
}
