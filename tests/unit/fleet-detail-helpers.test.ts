import { describe, expect, it } from "vitest";
import {
  assignedOr,
  distributionTotals,
  reconciliation,
  summarizeTransport,
  transactionCategoryLabel,
  transactionFeeLegLabel,
  tripParties,
  type TripRecord,
} from "@/app/admin/(fleet)/transports/[id]/transport-summary";
import {
  finalizeView,
  incidentCompletesLoad,
  incidentError,
  shortageChargeText,
} from "@/app/admin/(fleet)/transports/[id]/transport-checks";
import {
  buildDeliveryEdit,
  deliveryStatCards,
  editVariance,
  fmtMoneyLocal,
  fmtQtyLocal,
  isPlaceholderName,
  paymentStatusBadge,
  sellingPriceError,
  summarizeDelivery,
  type DeliveryRecord,
} from "@/app/admin/(fleet)/deliveries/[id]/delivery-summary";
import {
  buildConfirmRows,
  buildOutgoingRequest,
  feeLegSelectionKey,
  formatVolumeAndFee,
  getTransportLabelParts,
  inferSupplierPaymentType,
  outgoingPaymentError,
  supplierOrderBalanceAmount,
  supplierOrdersFor,
  type OutgoingFormData,
} from "@/components/fleet/payments/outgoing/outgoing-payment-helpers";

// UX-008a: the pure helpers pulled out of the trip, delivery and outgoing-payment screens.

const trip = (over: Partial<TripRecord> = {}): TripRecord => ({
  id: "trip-1",
  status: "IN_TRANSIT",
  litersCarried: "33000",
  ratePerLiter: "10",
  deliveries: [],
  lossLogs: [],
  transactions: [],
  ...over,
});

const drop = (id: string, despatched: number, received: number | null, extra: Partial<NonNullable<TripRecord["deliveries"]>[number]> = {}) => ({
  id,
  createdAt: "2026-12-20T08:00:00.000Z",
  litersDespatched: despatched,
  litersReceived: received,
  litersReturned: 0,
  ...extra,
});

describe("transport summary", () => {
  it("reconciles a fully delivered trip and allows closing", () => {
    const t = trip({ deliveries: [drop("d1", 20000, 20000), drop("d2", 13000, 13000)] });
    const s = summarizeTransport(t);
    expect(s.remainingVolume).toBe(0);
    expect(s.volumeBalances).toBe(true);
    expect(s.canFinalize).toBe(true);
    const view = finalizeView(s);
    expect(view.canFinalizeNow).toBe(true);
    expect(view.shortageChargeText).toBeNull();
    expect(view.confirmMessage).toMatch(/^Mark this transport as completed\?/);
  });

  it("blocks closing while a drop awaits reception or fuel is left on the truck", () => {
    const s = summarizeTransport(trip({ deliveries: [drop("d1", 20000, null)] }));
    expect(s.pendingDeliveryCount).toBe(1);
    expect(s.remainingVolume).toBe(13000);
    const view = finalizeView(s);
    expect(view.canFinalizeNow).toBe(false);
    expect(view.checks.find((c) => c.id === "reception")?.pass).toBe(false);
    expect(view.checks.find((c) => c.id === "truck")?.detail).toContain("13,000 L is still on the truck");
  });

  it("charges a transit shortage to the supplier for a local supplier, at the landed cost", () => {
    const s = summarizeTransport(
      trip({
        litersCarried: 10000,
        deliveries: [drop("d1", 10000, 9900)],
        order: { id: "o1", pricePerLitre: "900", loadingCostPerLitre: "5", supplierRecord: { supplierType: "LOCAL" } },
      })
    );
    expect(s.transitShortage).toBe(100);
    expect(s.shortageParty).toBe("SUPPLIER");
    expect(s.shortageFeeDeduction).toBe(90500);
    expect(shortageChargeText(s)).toContain("deducted from the supplier amount");
  });

  it("leaves a waived drop out of the chargeable shortage", () => {
    const s = summarizeTransport(trip({ litersCarried: 10000, deliveries: [drop("d1", 10000, 9900, { shortageDeducted: false })] }));
    expect(s.transitShortage).toBe(0);
    expect(s.deliveryVariance).toBe(100);
    expect(finalizeView(s).statCards[1].subtitle).toBe("100 L delivery variance (not deducted)");
  });

  it("asks for the supplier type before a shortage can be charged", () => {
    const s = summarizeTransport(trip({ litersCarried: 1000, deliveries: [drop("d1", 1000, 900)] }));
    expect(s.shortageParty).toBe("UNCONFIGURED");
    expect(shortageChargeText(s)).toMatch(/^Set the supplier type/);
  });

  it("closes as a complete loss when the whole load is logged lost", () => {
    const s = summarizeTransport(
      trip({ litersCarried: 5000, lossLogs: [{ id: "l1", createdAt: "2026-12-20T08:00:00.000Z", lossType: "ACCIDENT", lostQuantity: 5000, expensesIncurred: 2000 }] })
    );
    expect(s.isCompleteLoadLoss).toBe(true);
    expect(s.completeLossFinancialTotal).toBe(5000 * 10 + 2000);
    expect(finalizeView(s).confirmMessage).toMatch(/complete loss/);
  });

  it("works out the overview chart and the distribution totals", () => {
    const t = trip({ litersCarried: 1000, deliveries: [drop("d1", 600, 590), drop("d2", 300, null)] });
    const r = reconciliation(summarizeTransport(t));
    expect(r.variance).toBe(10);
    expect(r.slices.map((x) => x.name)).toEqual(["Delivered", "On truck", "Shortage"]);
    expect(distributionTotals(t.deliveries!)).toEqual({ despatched: 900, received: 590, variance: 10 });
  });

  it("shows Unassigned for missing or placeholder parties", () => {
    expect(assignedOr("unknown")).toBe("Unassigned");
    expect(assignedOr(null)).toBe("Unassigned");
    const p = tripParties(trip({ transporter: { name: "Sahel Haulage" }, truck: { plateNumber: "KAN-123-XY" }, driver: null, productType: "AGO" }));
    expect(p).toMatchObject({ transporter: "Sahel Haulage", truck: "KAN-123-XY", driver: "Unassigned", subtitle: "Sahel Haulage • KAN-123-XY • AGO" });
  });

  it("labels payments and their fee legs", () => {
    expect(transactionCategoryLabel("FLEET_EXPENSE")).toBe("Fleet Expense");
    expect(transactionCategoryLabel("OTHER")).toBe("OTHER");
    expect(transactionFeeLegLabel({ description: "Paid [Leg: Depot → Kano]" })).toBe("Depot → Kano");
    expect(transactionFeeLegLabel({ description: null })).toBe("—");
  });
});

describe("product-loss entry", () => {
  const rules = { isKnownType: true, notesRequired: true };
  const base = { lossType: "ACCIDENT", lostQuantity: "100", expensesIncurred: "", comment: "Tanker overturned at Zaria" };

  it("accepts a valid entry and refuses the usual mistakes", () => {
    expect(incidentError(base, { maxLosableVolume: 500 }, rules)).toBeNull();
    expect(incidentError({ ...base, lostQuantity: "0" }, { maxLosableVolume: 500 }, rules)).toBe("Lost quantity must be greater than 0");
    expect(incidentError({ ...base, lostQuantity: "600" }, { maxLosableVolume: 500 }, rules)).toBe("Incident quantity cannot exceed 500 L.");
    expect(incidentError({ ...base, comment: " " }, { maxLosableVolume: 500 }, rules)).toMatch(/notes are required/);
    expect(incidentError(base, { maxLosableVolume: 500 }, { ...rules, isKnownType: false })).toBe("Select an incident type");
  });

  it("marks the trip lost only when nothing was delivered and the whole load is gone", () => {
    expect(incidentCompletesLoad(5000, { distributedVolume: 0, loggedLostVolume: 0, effectiveLoadedVolume: 5000 })).toBe(true);
    expect(incidentCompletesLoad(4000, { distributedVolume: 0, loggedLostVolume: 0, effectiveLoadedVolume: 5000 })).toBe(false);
    expect(incidentCompletesLoad(5000, { distributedVolume: 100, loggedLostVolume: 0, effectiveLoadedVolume: 5000 })).toBe(false);
  });
});

const delivery = (over: Partial<DeliveryRecord> = {}): DeliveryRecord => ({
  id: "del-1",
  status: "UNPAID",
  createdAt: "2026-12-20T08:00:00.000Z",
  litersDespatched: "10000",
  litersReceived: "9900",
  litersReturned: "0",
  amountPerLiter: "950",
  totalExpectedAmount: "9405000",
  paymentReceived: "5000000",
  customer: { name: "Kano Fuel Depot" },
  transport: {
    status: "IN_TRANSIT",
    litersCarried: "33000",
    ratePerLiter: "12",
    transporter: { name: "Sahel Haulage" },
    truck: { plateNumber: "KAN-123-XY" },
    driver: { firstName: "Musa", lastName: "Bello" },
    order: { pricePerLitre: "900", loadingCostPerLitre: "0" },
    lossLogs: [{ lostQuantity: 500 }],
    deliveries: [{ id: "del-1", litersDespatched: 10000 }, { id: "del-2", litersDespatched: 12000 }],
  },
  ...over,
});

describe("delivery summary", () => {
  it("works out shortage, balance and the room left on the truck", () => {
    const s = summarizeDelivery(delivery(), null, "DEPOT");
    expect(s.effectiveShortage).toBe(100);
    expect(s.shortageParty).toBe("TRANSPORTER");
    expect(s.shortageChargeRate).toBe(900);
    expect(s.totalDeductionAmount).toBe(90000);
    expect(s.outstanding).toBe(4405000);
    expect(s.maxAvailableVolume).toBe(33000 - 12000 - 500);
    expect(s.driverName).toBe("Musa Bello");
    expect(s.recipientName).toBe("Kano Fuel Depot");
  });

  it("falls back past placeholder names", () => {
    expect(isPlaceholderName(" Unknown Driver ")).toBe(true);
    expect(isPlaceholderName("Musa")).toBe(false);
    const s = summarizeDelivery(delivery({ transport: { driver: { firstName: "unknown", phone: "08030000000" } } }), null, null);
    expect(s.driverName).toBe("08030000000");
  });

  it("formats and labels for the header and tiles", () => {
    expect(fmtQtyLocal(1234.5)).toBe("1,234.50");
    expect(fmtMoneyLocal(null)).toBe("—");
    expect(paymentStatusBadge("PART_PAID")).toEqual({ tone: "warning", label: "Partial payment" });
    expect(paymentStatusBadge("ANYTHING")).toEqual({ tone: "danger", label: "Unpaid" });
    const cards = deliveryStatCards(summarizeDelivery(delivery(), null, "LOCAL"), null);
    expect(cards.map((c) => c.title)).toEqual(["Despatched", "Received", "Shortage"]);
    expect(cards[2].fullValue).toContain("supplier bill uses litres received");
  });

  it("builds the edit request and refuses an over-dispatch", () => {
    const d = delivery({ litersReceived: null });
    const s = summarizeDelivery(d, null, "DEPOT");
    const input = { litersDespatched: "25000", stationId: "", litersReceived: "", amountPerLiter: "960", shortageMode: "PENDING" as const };
    expect(buildDeliveryEdit(input, d, s)).toEqual({ error: expect.stringContaining("exceeds transport's available quantity") });
    expect(buildDeliveryEdit({ ...input, litersDespatched: "9000", litersReceived: "8800" }, d, s)).toEqual({
      payload: { amountPerLiter: 960, litersDespatched: 9000, litersReceived: 8800, litersReturned: 0, shortageDeducted: false },
    });
    expect(editVariance({ litersDespatched: "9000", litersReceived: "8800" }, 10000)).toBe(200);
    expect(editVariance({ litersDespatched: "", litersReceived: "" }, 10000)).toBeNull();
  });

  it("needs a supplier type before confirming a deductible shortage", () => {
    const d = delivery({ litersReceived: null });
    const s = summarizeDelivery(d, null, null);
    const input = { litersDespatched: "", stationId: "", litersReceived: "9000", amountPerLiter: "", shortageMode: "CONFIRM_SHORTAGE" as const };
    expect(buildDeliveryEdit(input, d, s)).toEqual({ error: expect.stringMatching(/^Set the supplier type/) });
  });

  it("checks the selling price", () => {
    expect(sellingPriceError("0", false)).toBe("Enter a selling price greater than zero.");
    expect(sellingPriceError("950", true)).toMatch(/^Reopen the transport/);
    expect(sellingPriceError("950", false)).toBeNull();
  });
});

const form = (over: Partial<OutgoingFormData> = {}): OutgoingFormData => ({
  amount: "",
  description: "",
  paymentMethod: "BANK_TRANSFER",
  reference: "",
  receiptUrl: "",
  transporterId: "",
  truckId: "",
  orderId: "",
  transportId: "",
  bankAccountId: "bank-1",
  supplierId: "",
  supplierOrderId: "none",
  paymentType: "ADVANCE_DEPOSIT",
  ...over,
});

describe("outgoing payment helpers", () => {
  it("infers the supplier payment type from amount and balance", () => {
    const order = { id: "o1", balance: 1000000, paymentPaid: 0 };
    expect(inferSupplierPaymentType(null, "500")).toBe("ADVANCE_DEPOSIT");
    expect(inferSupplierPaymentType(order, "400000")).toBe("PART_PAYMENT");
    expect(inferSupplierPaymentType(order, "1000000")).toBe("FULL_SETTLEMENT");
    expect(inferSupplierPaymentType({ ...order, paymentPaid: 200000 }, "1000000")).toBe("DEBT_CLEARANCE");
    expect(inferSupplierPaymentType(order, "", "PART_PAYMENT")).toBe("PART_PAYMENT");
    expect(supplierOrderBalanceAmount({ balance: 0 })).toBe("");
  });

  it("lists only orders with money due for the chosen supplier", () => {
    const metadata = {
      suppliers: [{ id: "s1", name: "Dangote Depot" }],
      orders: [
        { id: "o1", supplierId: "s1", balance: 10 },
        { id: "o2", supplier: "Dangote Depot", balance: 10 },
        { id: "o3", supplierId: "s1", balance: 0 },
        { id: "o4", supplierId: "s2", balance: 10 },
      ],
    };
    expect(supplierOrdersFor(metadata, "s1").map((o) => o.id)).toEqual(["o1", "o2"]);
  });

  it("refuses an amount above the order balance or the deposit", () => {
    const sel = { category: "SUPPLIER_PAYMENT" as const, feeLeg: "" as const, supplierOrder: { id: "o1", balance: 1000 }, supplier: { id: "s1", name: "S", depositBalance: 50 } };
    expect(outgoingPaymentError(form({ supplierId: "s1", amount: "2000" }), sel)).toBe("Amount cannot exceed remaining ₦1,000");
    expect(outgoingPaymentError(form({ supplierId: "s1", amount: "100", paymentMethod: "DEPOSIT" }), sel)).toBe("Insufficient supplier deposit balance.");
    expect(outgoingPaymentError(form(), { ...sel, category: "" })).toBe("Please select an expense category.");
    expect(outgoingPaymentError(form(), { ...sel, category: "TRANSPORT_FEE" })).toBe("Select a transport fee leg.");
  });

  it("sends each category to its endpoint, without a bank account for cash or deposit", () => {
    const transport = { id: "t1", litersCarried: 1, ratePerLiter: 1, transporterId: "tr-1", deliveries: [{ id: "d1" }] };
    const supplier = buildOutgoingRequest(form({ supplierId: "s1", amount: "500", paymentMethod: "DEPOSIT" }), "SUPPLIER_PAYMENT", { feeLeg: "", deliveryId: "", transport: null });
    expect(supplier.endpoint).toBe("/api/tenant/fleet/payments/outflow/supplier");
    expect(supplier.payload.bankAccountId).toBeUndefined();
    const fee = buildOutgoingRequest(form({ transportId: "t1", amount: "10" }), "TRANSPORT_FEE", { feeLeg: "PRIMARY_TO_SUBSEQUENT", deliveryId: "", transport });
    expect(fee.payload).toMatchObject({ transporterId: "tr-1", deliveryId: "d1", bankAccountId: "bank-1" });
    const personal = buildOutgoingRequest(form({ amount: "5", paymentMethod: "CASH" }), "PERSONAL_EXPENSE", { feeLeg: "", deliveryId: "", transport: null });
    expect(personal).toMatchObject({ endpoint: "/api/tenant/fleet/payments/outflow/expense", payload: { expenseType: "PERSONAL", bankAccountId: undefined } });
    expect(personal.payload).not.toHaveProperty("truckId");
  });

  it("labels trips, legs and the confirm rows", () => {
    expect(getTransportLabelParts({ id: "abcdef123456", litersCarried: 33000, ratePerLiter: 1, deliveries: [{ id: "d", station: { name: "Kano Main" } }] })).toMatchObject({
      ref: "To: Kano Main",
      transporter: "Ad-hoc Transporter",
      truck: "Unassigned Truck",
      destination: "Kano Main",
      volume: "33,000 L",
    });
    expect(formatVolumeAndFee(0, 5000)).toBe("₦5,000");
    expect(feeLegSelectionKey("PRIMARY_TO_SUBSEQUENT", "d1")).toBe("PRIMARY_TO_SUBSEQUENT:d1");
    expect(feeLegSelectionKey("FULL_TRIP", "d1")).toBe("FULL_TRIP");
    const rows = buildConfirmRows(form({ reference: "TXN-1" }), {
      category: "SUPPLIER_PAYMENT",
      feeLeg: "",
      supplier: { id: "s1", name: "Dangote Depot" },
      supplierOrder: { id: "o1", reference: "PO-7", billableLiters: 33000, supplierShortageLiters: 100, shortageAmount: 90000, balance: 1000 },
      transport: null,
      transporter: null,
      bank: { id: "b", bankName: "GTBank", accountName: "Ops" },
      paymentTypeLabel: "Part payment",
      feeLegLabel: undefined,
    });
    expect(rows.map((r) => `${r.label}: ${r.value}`)).toEqual([
      "Category: Supplier Payment",
      "Supplier: Dangote Depot",
      "Order: PO-7",
      "Payment type: Part payment",
      "Billable volume: 33,000 L",
      "Shortage: 100 L (−₦90,000)",
      "Outstanding: ₦1,000",
      "Payment Method: BANK TRANSFER",
      "Paying From: GTBank • Ops",
      "Reference: TXN-1",
    ]);
  });
});
