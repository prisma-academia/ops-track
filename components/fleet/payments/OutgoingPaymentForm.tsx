"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Save,
  Check,
  ChevronsUpDown,
  AlertCircleIcon,
  ImageIcon,
  UploadIcon,
  XIcon,
  Loader2,
  ArrowLeft,
  FileText,
  ExternalLink,
  Eye,
  Route,
  Split,
  UserRound,
  Truck,
  ClipboardList,
  Landmark,
  Hash,
  Banknote,
  AlignLeft,
} from "lucide-react";
import {
  FieldIcon,
  IconSelectItems,
  OUTGOING_PAYMENT_METHOD_OPTIONS,
  PAYMENT_TYPE_OPTIONS,
} from "@/components/fleet/payments/payment-method-options";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowUpRight01Icon,
  BuildingIcon,
  TankerTruckIcon,
  Route03Icon,
} from "@hugeicons/core-free-icons";
import { FilePreviewTrigger } from "@/components/file-viewer-modal";
import { cn } from "@/lib/utils";
import { apiPost } from "@/lib/client/api";
import { useFileUpload } from "@/hooks/use-file-upload";
import { useRouter } from "next/navigation";
import type { TransportFeeLeg } from "@/lib/generated/prisma/client";
import {
  getAvailableFeeLegs,
  getFeeLegBreakdown,
  getRemainingForLeg,
} from "@/lib/fleet/transport-fees";
import { PaymentConfirmDialog, type PaymentSummaryRow } from "@/components/fleet/payments/payment-dialogs";

type ExpenseCategory =
  | "PERSONAL_EXPENSE"
  | "FLEET_EXPENSE"
  | "SUPPLIER_PAYMENT"
  | "TRANSPORT_FEE"
  | "PAYROLL";

function orderHasSupplierBalance(order: { balance?: unknown } | null | undefined) {
  return Number(order?.balance ?? 0) > 0.001;
}

function transportHasUnpaidFeeLegs(
  transport: Parameters<typeof getAvailableFeeLegs>[0] & {
    transactions?: Parameters<typeof getAvailableFeeLegs>[1];
  },
  originToDepotFee: number,
) {
  return (
    getAvailableFeeLegs(transport, transport.transactions || [], { originToDepotFee }).length >
    0
  );
}

function inferSupplierPaymentType(
  order: any | null,
  amount: string,
  currentType?: string,
) {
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

function isSupplierFullPaymentType(paymentType: string) {
  return paymentType === "FULL_SETTLEMENT" || paymentType === "DEBT_CLEARANCE";
}

function supplierOrderBalanceAmount(order: { balance?: unknown } | null | undefined) {
  const balance = Number(order?.balance ?? 0);
  return balance > 0 ? String(balance) : "";
}

function SummaryRow({
  label,
  value,
  emphasis,
  subtle,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
  subtle?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm border-b border-border/60 last:border-b-0">
      <span className={cn("text-muted-foreground", subtle && "opacity-60")}>{label}</span>
      <span className={cn("font-medium text-right truncate max-w-[60%]", emphasis && "font-semibold", subtle && "opacity-60")}>
        {value}
      </span>
    </div>
  );
}

const CATEGORY_OPTIONS: Array<{
  value: ExpenseCategory;
  title: string;
  description: string;
  icon: typeof BuildingIcon;
}> = [
  {
    value: "PERSONAL_EXPENSE",
    title: "Personal / Administrative",
    description: "Office supplies, admin costs, and other non-fleet expenses.",
    icon: BuildingIcon,
  },
  {
    value: "FLEET_EXPENSE",
    title: "Fleet-Related Expense",
    description: "Fuel, maintenance, tickets, or other trip-related costs.",
    icon: TankerTruckIcon,
  },
  {
    value: "SUPPLIER_PAYMENT",
    title: "Supplier Payment",
    description: "Pay a product supplier for fleet orders or advance deposit.",
    icon: BuildingIcon,
  },
  {
    value: "TRANSPORT_FEE",
    title: "Transport Fee Payment",
    description: "Payout to a transporter for a completed delivery leg.",
    icon: Route03Icon,
  },
  {
    value: "PAYROLL",
    title: "Station Payroll",
    description: "Salary payment to station staff (recorded as station payroll).",
    icon: BuildingIcon,
  },
];

function getDeliveryVolumeAndFee(d: any) {
  const name = d?.station?.name || d?.customer?.name || "Secondary stop";
  const liters = Number(d?.litersReceived ?? d?.litersDespatched ?? 0);
  const amount =
    Number(d?.transportCost || 0) > 0
      ? Number(d.transportCost)
      : liters * Number(d?.transportRate || 0);
  return { name, liters, amount };
}

function formatVolumeAndFee(liters: number, amount: number) {
  const parts: string[] = [];
  if (liters > 0) parts.push(`${liters.toLocaleString()} L`);
  if (amount > 0) parts.push(`₦${amount.toLocaleString()}`);
  return parts.join(" • ");
}

function getTransportLabelParts(t: any) {
  if (!t) return { ref: "", transporter: "", truck: "", destination: "", volume: "" };

  const ref =
    t.order?.reference ||
    (t.order?.supplier ? `Supplier: ${t.order.supplier}` : "") ||
    (t.orderId ? `Order #${t.orderId.slice(0, 8)}` : "") ||
    (t.deliveries?.[0]?.station?.name ? `To: ${t.deliveries[0].station.name}` : "") ||
    (t.deliveries?.[0]?.customer?.name ? `To: ${t.deliveries[0].customer.name}` : "") ||
    `Trip #${t.id?.slice(0, 8) || "N/A"}`;

  const transporter =
    (t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name) ||
    t.oneTimeTransporterName ||
    t.transporter?.name ||
    "Ad-hoc Transporter";

  const truck =
    (t.isOneTime ? t.oneTimeTruckPlate : (t.truck?.plateNumber || t.truck?.name)) ||
    t.oneTimeTruckPlate ||
    t.truck?.plateNumber ||
    t.truck?.name ||
    "Unassigned Truck";

  const destination =
    t.destination ||
    t.deliveries?.[0]?.station?.name ||
    t.deliveries?.[0]?.customer?.name ||
    "Direct";

  const volume = Number(t.litersCarried || 0) > 0 ? `${Number(t.litersCarried).toLocaleString()} L` : "";

  return { ref, transporter, truck, destination, volume };
}

export type OutgoingPaymentSupplierLink = {
  supplierId: string;
  supplierOrderId?: string;
};

export default function OutgoingPaymentForm({
  metadata,
  loading,
  initialSupplierLink,
}: {
  metadata: any;
  loading: boolean;
  initialSupplierLink?: OutgoingPaymentSupplierLink;
}) {
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  const [category, setCategory] = useState<ExpenseCategory | "">(
    initialSupplierLink?.supplierId ? "SUPPLIER_PAYMENT" : "",
  );
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categoryFormLoading, setCategoryFormLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [transportOpen, setTransportOpen] = useState(false);
  const [transporterOpen, setTransporterOpen] = useState(false);
  const [truckOpen, setTruckOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierOrderOpen, setSupplierOrderOpen] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const [stationOpen, setStationOpen] = useState(false);
  const [payeeOpen, setPayeeOpen] = useState(false);
  const [feeLegOpen, setFeeLegOpen] = useState(false);
  const [feeLeg, setFeeLeg] = useState<TransportFeeLeg | "">("");
  const [deliveryId, setDeliveryId] = useState("");

  const feeLegSelectionKey = feeLeg
    ? feeLeg === "PRIMARY_TO_SUBSEQUENT" && deliveryId
      ? `${feeLeg}:${deliveryId}`
      : feeLeg
    : "";

  const [formData, setFormData] = useState({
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
    stationId: "",
    payeeUserId: "",
  });

  const maxSizeMB = 5;
  const maxSize = maxSizeMB * 1024 * 1024;
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [
    { files, isDragging, errors: uploadErrors },
    { handleDragEnter, handleDragLeave, handleDragOver, handleDrop, openFileDialog, removeFile, getInputProps },
  ] = useFileUpload({
    accept: "image/png,image/jpeg,image/jpg,image/webp,application/pdf,.pdf",
    maxSize,
    onFilesAdded: async (addedFiles) => {
      const file = addedFiles[0]?.file;
      if (!file || !(file instanceof File)) return;
      setUploadError(null);
      setUploading(true);
      try {
        const fileType =
          file.type ||
          (file.name.toLowerCase().endsWith(".pdf")
            ? "application/pdf"
            : "image/png");
        const res = await apiPost<any>("/api/tenant/fleet/payments/upload", { contentType: fileType });
        if (res.error || !res.data) {
          setUploadError(res.error?.message ?? "Upload could not be started.");
          return;
        }

        let publicUrl = "";
        if (res.data.uploadType === "cloudinary") {
          const formDataObj = new FormData();
          formDataObj.append("file", file);
          formDataObj.append("api_key", res.data.apiKey);
          formDataObj.append("timestamp", res.data.timestamp.toString());
          formDataObj.append("signature", res.data.signature);

          const uploadRes = await fetch(res.data.url, { method: "POST", body: formDataObj });
          if (!uploadRes.ok) {
            setUploadError("Cloudinary upload failed.");
            return;
          }
          const cloudinaryData = await uploadRes.json();
          publicUrl = cloudinaryData.secure_url;
        } else {
          const put = await fetch(res.data.url, {
            method: "PUT",
            headers: { "Content-Type": fileType },
            body: file,
          });
          if (!put.ok) {
            setUploadError("S3 Upload failed.");
            return;

          }
          publicUrl = res.data.publicUrl;
        }
        setFormData((prev) => ({ ...prev, receiptUrl: publicUrl }));
      } catch (err: any) {
        setUploadError(err.message || "Failed to upload.");
      } finally {
        setUploading(false);
      }
    }
  });

  const previewUrl = formData.receiptUrl || (files[0]?.preview || null);
  const displayFileName =
    (files[0]?.file instanceof File ? files[0].file.name : null) ||
    "Payment Receipt";
  const isPdf = Boolean(
    (files[0]?.file instanceof File &&
      (files[0].file.type === "application/pdf" ||
        files[0].file.name.toLowerCase().endsWith(".pdf"))) ||
      (previewUrl && previewUrl.toLowerCase().includes(".pdf"))
  );

  const originToDepotFee = metadata?.originToDepotFee ?? 0;

  const selectedTransport = formData.transportId 
    ? metadata?.transports?.find((t: any) => t.id === formData.transportId)
    : null;

  const availableFeeLegs = selectedTransport && category === "TRANSPORT_FEE"
    ? getAvailableFeeLegs(selectedTransport, selectedTransport.transactions || [], { originToDepotFee })
    : [];

  const feeBreakdown = selectedTransport && category === "TRANSPORT_FEE"
    ? getFeeLegBreakdown(selectedTransport, selectedTransport.transactions || [], { originToDepotFee })
    : [];

  const hasPrefilledTransporter = Boolean(
    formData.transportId && (formData.transporterId || selectedTransport?.oneTimeTransporterName)
  );
  const hasPrefilledTruck = Boolean(
    formData.transportId && (formData.truckId || selectedTransport?.oneTimeTruckPlate)
  );
  const hasPrefilledOrder = Boolean(
    formData.transportId && formData.orderId
  );

  useEffect(() => {
    if ((category === "TRANSPORT_FEE" || category === "FLEET_EXPENSE") && formData.transportId && metadata?.transports) {
      const t = metadata.transports.find((x: any) => x.id === formData.transportId);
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

  const supplierOrders = (metadata?.orders || []).filter(
    (o: any) =>
      orderHasSupplierBalance(o) &&
      (!formData.supplierId ||
        o.supplierId === formData.supplierId ||
        metadata?.suppliers?.find((s: any) => s.id === formData.supplierId)?.name === o.supplier),
  );

  const transportTripOptions =
    category === "TRANSPORT_FEE"
      ? (metadata?.transports || []).filter((t: any) =>
          transportHasUnpaidFeeLegs(t, originToDepotFee),
        )
      : metadata?.transports || [];

  const selectedSupplierOrder =
    formData.supplierOrderId && formData.supplierOrderId !== "none"
      ? metadata?.orders?.find((o: any) => o.id === formData.supplierOrderId)
      : null;

  const selectedSupplier = metadata?.suppliers?.find(
    (s: any) => s.id === formData.supplierId,
  );

  useEffect(() => {
    if (category !== "SUPPLIER_PAYMENT") return;
    setFormData((prev) => {
      if (category !== "SUPPLIER_PAYMENT") return prev;
      const order =
        prev.supplierOrderId && prev.supplierOrderId !== "none"
          ? metadata?.orders?.find((o: any) => o.id === prev.supplierOrderId) ?? null
          : null;
      const nextType = inferSupplierPaymentType(order, prev.amount, prev.paymentType);
      return prev.paymentType === nextType ? prev : { ...prev, paymentType: nextType };
    });
  }, [category, formData.supplierOrderId, formData.amount, metadata?.orders, selectedSupplierOrder]);

  useEffect(() => {
    if (category !== "SUPPLIER_PAYMENT") return;
    if (!selectedSupplierOrder || !isSupplierFullPaymentType(formData.paymentType)) return;
    const nextAmount = supplierOrderBalanceAmount(selectedSupplierOrder);
    if (!nextAmount) return;
    setFormData((prev) => (prev.amount === nextAmount ? prev : { ...prev, amount: nextAmount }));
  }, [category, formData.paymentType, formData.supplierOrderId, selectedSupplierOrder]);

  useEffect(() => {
    if (!metadata || category !== "SUPPLIER_PAYMENT") return;
    if (formData.supplierOrderId === "none") return;
    const order = metadata.orders?.find((o: any) => o.id === formData.supplierOrderId);
    if (order && !orderHasSupplierBalance(order)) {
      setFormData((prev) => ({ ...prev, supplierOrderId: "none" }));
    }
  }, [category, formData.supplierOrderId, metadata]);

  useEffect(() => {
    if (!metadata || category !== "TRANSPORT_FEE" || !formData.transportId) return;
    const transport = metadata.transports?.find((t: any) => t.id === formData.transportId);
    if (!transport || !transportHasUnpaidFeeLegs(transport, originToDepotFee)) {
      setFormData((prev) => ({
        ...prev,
        transportId: "",
        transporterId: "",
        truckId: "",
        orderId: "",
        amount: "",
      }));
      setFeeLeg("");
      setDeliveryId("");
    }
  }, [category, formData.transportId, metadata, originToDepotFee]);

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

  const payrollStation = useMemo(
    () => metadata?.stations?.find((s: any) => s.id === formData.stationId) ?? null,
    [metadata?.stations, formData.stationId],
  );

  const payrollStaff = payrollStation?.staff ?? [];

  const payrollBankAccounts = useMemo(() => {
    if (!formData.stationId) return [];
    return (metadata?.stationBankAssignments ?? [])
      .filter((row: any) => row.stationId === formData.stationId)
      .map((row: any) => row.bankAccount)
      .filter(Boolean);
  }, [formData.stationId, metadata?.stationBankAssignments]);

  const activeBankAccounts =
    category === "PAYROLL" ? payrollBankAccounts : metadata?.bankAccounts ?? [];

  const selectedPayrollStaff = payrollStaff.find((u: any) => u.id === formData.payeeUserId);

  function payrollStaffLabel(user: {
    firstName?: string | null;
    lastName?: string | null;
    email: string;
  }) {
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
    return name || user.email;
  }

  useEffect(() => {
    if (category !== "PAYROLL") return;
    if (
      formData.payeeUserId &&
      !payrollStaff.some((u: any) => u.id === formData.payeeUserId)
    ) {
      setFormData((prev) => ({ ...prev, payeeUserId: "" }));
    }
    if (
      formData.bankAccountId &&
      !payrollBankAccounts.some((a: any) => a.id === formData.bankAccountId)
    ) {
      setFormData((prev) => ({ ...prev, bankAccountId: "" }));
    }
  }, [category, formData.stationId, payrollStaff, payrollBankAccounts, formData.payeeUserId, formData.bankAccountId]);

  const handleSelectCategory = (value: ExpenseCategory) => {
    setCategory(value);
    setCategoryOpen(false);
    setCategoryFormLoading(true);
  };

  const handleClearCategory = () => {
    setCategory("");
    setCategoryFormLoading(false);
  };

  const validateBeforeConfirm = (): boolean => {
    if (!category) {
      toast.error("Please select an expense category.");
      return false;
    }
    if (category === "TRANSPORT_FEE" && !feeLeg) {
      toast.error("Select a transport fee leg.");
      return false;
    }
    if (category === "SUPPLIER_PAYMENT") {
      if (!formData.supplierId) {
        toast.error("Select a supplier.");
        return false;
      }
      if (!formData.amount || Number(formData.amount) <= 0) {
        toast.error("Enter a valid amount.");
        return false;
      }
      if (
        selectedSupplierOrder &&
        Number(formData.amount) > Number(selectedSupplierOrder.balance || 0)
      ) {
        toast.error(
          `Amount cannot exceed remaining ₦${Number(selectedSupplierOrder.balance).toLocaleString()}`,
        );
        return false;
      }
      if (
        formData.paymentMethod === "DEPOSIT" &&
        selectedSupplier &&
        Number(formData.amount) > Number(selectedSupplier.depositBalance || 0)
      ) {
        toast.error("Insufficient supplier deposit balance.");
        return false;
      }
    }
    if (category === "PAYROLL") {
      if (!formData.stationId) {
        toast.error("Select a station.");
        return false;
      }
      if (!formData.payeeUserId) {
        toast.error("Select the staff member receiving payroll.");
        return false;
      }
      if (!formData.amount || Number(formData.amount) <= 0) {
        toast.error("Enter a valid amount.");
        return false;
      }
      if (
        formData.paymentMethod !== "CASH" &&
        formData.paymentMethod !== "DEPOSIT" &&
        !formData.bankAccountId
      ) {
        toast.error("Select the station bank account for this payment.");
        return false;
      }
    }
    return true;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateBeforeConfirm()) return;
    setConfirmOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    setSubmitting(true);
    try {
      let endpoint = `/api/tenant/fleet/payments/outflow/expense`;
      let payload: any = {
        amount: Number(formData.amount),
        description: formData.description,
        paymentMethod: formData.paymentMethod,
        reference: formData.reference,
        receiptUrl: formData.receiptUrl,
        bankAccountId: formData.paymentMethod !== "CASH" ? formData.bankAccountId : undefined,
      };

      if (category === "PERSONAL_EXPENSE") {
        payload.expenseType = "PERSONAL";
      } else if (category === "FLEET_EXPENSE") {
        payload.expenseType = "FLEET";
        payload.transporterId = formData.transporterId || undefined;
        payload.truckId = formData.truckId || undefined;
        payload.orderId = formData.orderId || undefined;
        payload.transportId = formData.transportId || undefined;
      } else if (category === "SUPPLIER_PAYMENT") {
        endpoint = `/api/tenant/fleet/payments/outflow/supplier`;
        payload = {
          supplierId: formData.supplierId,
          orderId:
            formData.supplierOrderId === "none" ? undefined : formData.supplierOrderId,
          amount: Number(formData.amount),
          paymentType: formData.paymentType,
          paymentMethod: formData.paymentMethod,
          reference: formData.reference || undefined,
          receiptUrl: formData.receiptUrl || undefined,
          description: formData.description || undefined,
          bankAccountId:
            formData.paymentMethod !== "CASH" && formData.paymentMethod !== "DEPOSIT"
              ? formData.bankAccountId
              : undefined,
        };
      } else if (category === "TRANSPORT_FEE") {
        endpoint = `/api/tenant/fleet/payments/outflow/transport`;
        payload = {
          transportId: formData.transportId,
          transporterId: formData.transporterId || selectedTransport?.transporterId || undefined,
          amount: Number(formData.amount),
          feeLeg,
          deliveryId:
            feeLeg === "PRIMARY_TO_SUBSEQUENT"
              ? deliveryId || selectedTransport?.deliveries?.[0]?.id || null
              : null,
          paymentMethod: formData.paymentMethod,
          reference: formData.reference || undefined,
          receiptUrl: formData.receiptUrl || undefined,
          description: formData.description || undefined,
          bankAccountId: formData.paymentMethod !== "CASH" ? formData.bankAccountId : undefined,
        };
      } else if (category === "PAYROLL") {
        endpoint = `/api/tenant/fleet/payments/outflow/payroll`;
        payload = {
          stationId: formData.stationId,
          payeeUserId: formData.payeeUserId,
          amount: Number(formData.amount),
          paymentMethod: formData.paymentMethod,
          reference: formData.reference || undefined,
          receiptUrl: formData.receiptUrl || undefined,
          description: formData.description || undefined,
          bankAccountId:
            formData.paymentMethod !== "CASH" && formData.paymentMethod !== "DEPOSIT"
              ? formData.bankAccountId
              : undefined,
        };
      }

      const res = await apiPost<any>(endpoint, payload);

      if (!res.error) {
        setConfirmOpen(false);
        toast.success("Payment recorded", {
          description: `₦${Number(formData.amount).toLocaleString()} has been logged successfully.`,
        });
        router.push("/admin/payments");
        return;
      }
      setConfirmOpen(false);
      toast.error(res.error?.message || "Failed to record payment. Please try again.");
    } catch (e) {
      console.error(e);
      setConfirmOpen(false);
      toast.error("Something went wrong while recording this payment.");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedDeliveries = selectedTransport?.deliveries || [];

  const selectedBank = formData.bankAccountId
    ? activeBankAccounts.find((a: any) => a.id === formData.bankAccountId)
    : null;
  const selectedTransporter = formData.transporterId
    ? metadata?.transporters?.find((t: any) => t.id === formData.transporterId)
    : null;
  const categoryMeta = CATEGORY_OPTIONS.find((c) => c.value === category);

  const confirmRows: PaymentSummaryRow[] = [
    { label: "Category", value: categoryMeta?.title || "—", emphasis: true },
    ...(category === "SUPPLIER_PAYMENT"
      ? [
          { label: "Supplier", value: selectedSupplier?.name || "—" },
          {
            label: "Order",
            value: selectedSupplierOrder?.reference || "Advance / no order",
          },
          {
            label: "Payment type",
            value:
              PAYMENT_TYPE_OPTIONS.find((p) => p.value === formData.paymentType)?.label ||
              formData.paymentType,
          },
          ...(selectedSupplierOrder
            ? [
                {
                  label: "Billable volume",
                  value: `${Number(
                    selectedSupplierOrder.billableLiters ?? selectedSupplierOrder.litersOrdered,
                  ).toLocaleString()} L`,
                },
                ...(Number(selectedSupplierOrder.supplierShortageLiters || 0) > 0
                  ? [
                      {
                        label: "Shortage",
                        value: `${Number(selectedSupplierOrder.supplierShortageLiters).toLocaleString()} L (−₦${Number(
                          selectedSupplierOrder.shortageAmount || 0,
                        ).toLocaleString()})`,
                      },
                    ]
                  : []),
                {
                  label: "Outstanding",
                  value: `₦${Number(selectedSupplierOrder.balance || 0).toLocaleString()}`,
                  emphasis: true,
                },
              ]
            : []),
        ]
      : []),
    ...(category === "TRANSPORT_FEE"
      ? [
          { label: "Transport Trip", value: selectedTransport?.order?.reference || selectedTransport?.destination || "—" },
          {
            label: "Fee Leg",
            value:
              availableFeeLegs.find((l) => (l.deliveryId ? `${l.feeLeg}:${l.deliveryId}` : l.feeLeg) === feeLegSelectionKey)?.label ||
              "—",
          },
        ]
      : []),
    ...(category === "PAYROLL"
      ? [
          {
            label: "Station",
            value: payrollStation
              ? `${payrollStation.name}${payrollStation.code ? ` (${payrollStation.code})` : ""}`
              : "—",
          },
          {
            label: "Payee",
            value: selectedPayrollStaff ? payrollStaffLabel(selectedPayrollStaff) : "—",
            emphasis: true,
          },
        ]
      : []),
    ...(selectedTransporter ? [{ label: "Transporter", value: selectedTransporter.name }] : []),
    { label: "Payment Method", value: formData.paymentMethod.replace(/_/g, " ") },
    ...(selectedBank ? [{ label: "Paying From", value: `${selectedBank.bankName}${selectedBank.accountName ? " • " + selectedBank.accountName : ""}` }] : []),
    ...(formData.reference ? [{ label: "Reference", value: formData.reference }] : []),
    ...(formData.description ? [{ label: "Description", value: formData.description }] : []),
  ];

  return (
    <>
    <div
      className={cn(
        "grid grid-cols-1 gap-6",
        showPaymentForm && "lg:grid-cols-3",
      )}
    >
      <div className={cn(showPaymentForm ? "lg:col-span-2" : "max-w-2xl")}>
        <Card className="overflow-hidden">
          <CardHeader
            className={cn(
              "flex flex-col md:flex-row md:items-center justify-between gap-4 border-b",
              "bg-gradient-to-r from-rose-500/12 via-rose-500/5 to-transparent border-rose-500/20",
            )}
          >
            <div className="flex items-center gap-4">
              <Button
                variant="outline"
                size="icon"
                asChild
                className="h-10 w-10 shrink-0 border-rose-500/20 bg-background/80"
              >
                <Link href="/admin/payments">
                  <ArrowLeft className="h-4 w-4" />
                </Link>
              </Button>
              <span
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-background/80 text-rose-600 shadow-sm ring-1 ring-rose-500/25 dark:text-rose-400"
                aria-hidden
              >
                <HugeiconsIcon icon={ArrowUpRight01Icon} size={22} strokeWidth={2} />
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
              <div className="space-y-2">
                  <Label>Expense Category *</Label>
                  <Popover open={categoryOpen} onOpenChange={setCategoryOpen}>
                    <PopoverTrigger asChild className="w-full">
                      <Button
                        variant="outline"
                        role="combobox"
                        aria-expanded={categoryOpen}
                        className="w-full justify-between font-normal text-left h-auto py-2.5"
                      >
                        <div className="flex items-center gap-2.5 truncate pr-4">
                          {categoryMeta ? (
                            <>
                              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                                <HugeiconsIcon icon={categoryMeta.icon} size={16} strokeWidth={2} />
                              </div>
                              <div className="flex flex-col text-left">
                                <span className="text-sm font-medium">{categoryMeta.title}</span>
                                <span className="text-xs text-muted-foreground truncate">{categoryMeta.description}</span>
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground text-sm">Select expense category...</span>
                          )}
                        </div>
                        <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      className="p-0"
                      style={{ width: 'var(--radix-popover-trigger-width)' }}
                      align="start"
                    >
                      <Command>
                        <CommandList>
                          <CommandGroup>
                            {CATEGORY_OPTIONS.map((opt) => {
                              const isSelected = category === opt.value;
                              return (
                                <CommandItem
                                  key={opt.value}
                                  value={`${opt.title} ${opt.description}`}
                                  onSelect={() => handleSelectCategory(opt.value)}
                                  className="flex items-center gap-3 p-3 cursor-pointer"
                                >
                                  <div
                                    className={cn(
                                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors",
                                      isSelected
                                        ? "border-primary/40 bg-primary/15 text-primary"
                                        : "border-border/60 bg-muted/40 text-muted-foreground"
                                    )}
                                  >
                                    <HugeiconsIcon icon={opt.icon} size={18} strokeWidth={2} />
                                  </div>
                                  <div className="flex flex-col text-left flex-1 min-w-0">
                                    <span className={cn("font-medium text-sm", isSelected && "font-semibold text-primary")}>
                                      {opt.title}
                                    </span>
                                    <span className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                                      {opt.description}
                                    </span>
                                  </div>
                                  <Check
                                    className={cn(
                                      "ml-auto h-4 w-4 shrink-0 transition-opacity",
                                      isSelected ? "opacity-100 text-primary" : "opacity-0"
                                    )}
                                  />
                                </CommandItem>
                              );
                            })}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                {category && (
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0 text-xs text-muted-foreground"
                    onClick={handleClearCategory}
                  >
                    Change category
                  </Button>
                )}
              </div>

            {category && (categoryFormLoading || loading) && (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-muted-foreground">
                <Loader2 className="size-8 animate-spin" />
                <p className="text-sm">Loading payment form…</p>
              </div>
            )}

            {showPaymentForm && (
            <form onSubmit={handleSubmit} className="space-y-6 animate-in fade-in duration-300">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

        {category === "PAYROLL" && (
          <>
            <div className="space-y-2 md:col-span-2">
              <Label>Station *</Label>
              <Popover open={stationOpen} onOpenChange={setStationOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between font-normal">
                    {payrollStation
                      ? `${payrollStation.name}${payrollStation.code ? ` (${payrollStation.code})` : ""}`
                      : "Select station..."}
                    <ChevronsUpDown className="h-4 w-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
                  <Command>
                    <CommandInput placeholder="Search station..." />
                    <CommandList>
                      <CommandEmpty>No station found.</CommandEmpty>
                      <CommandGroup>
                        {(metadata?.stations || []).map((s: any) => (
                          <CommandItem
                            key={s.id}
                            value={`${s.name} ${s.code || ""}`}
                            onSelect={() => {
                              setFormData({
                                ...formData,
                                stationId: s.id,
                                payeeUserId: "",
                                bankAccountId: "",
                              });
                              setStationOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                formData.stationId === s.id ? "opacity-100" : "opacity-0",
                              )}
                            />
                            {s.name}
                            {s.code ? ` (${s.code})` : ""}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>Staff member (payee) *</Label>
              <Popover open={payeeOpen} onOpenChange={setPayeeOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-between font-normal"
                    disabled={!formData.stationId || payrollStaff.length === 0}
                  >
                    {selectedPayrollStaff
                      ? payrollStaffLabel(selectedPayrollStaff)
                      : !formData.stationId
                        ? "Select a station first"
                        : payrollStaff.length === 0
                          ? "No staff on this station"
                          : "Select staff member..."}
                    <ChevronsUpDown className="h-4 w-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
                  <Command>
                    <CommandInput placeholder="Search staff..." />
                    <CommandList>
                      <CommandEmpty>No staff on this station.</CommandEmpty>
                      <CommandGroup>
                        {payrollStaff.map((u: any) => (
                          <CommandItem
                            key={u.id}
                            value={`${payrollStaffLabel(u)} ${u.email}`}
                            onSelect={() => {
                              setFormData({ ...formData, payeeUserId: u.id });
                              setPayeeOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                formData.payeeUserId === u.id ? "opacity-100" : "opacity-0",
                              )}
                            />
                            {payrollStaffLabel(u)}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          </>
        )}

        {category === "SUPPLIER_PAYMENT" && (
          <>
            <div className="space-y-2 md:col-span-2">
              <Label>Supplier *</Label>
              <Popover open={supplierOpen} onOpenChange={setSupplierOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between font-normal">
                    {selectedSupplier?.name || "Select supplier..."}
                    <ChevronsUpDown className="h-4 w-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
                  <Command>
                    <CommandInput placeholder="Search supplier..." />
                    <CommandList>
                      <CommandEmpty>No supplier found.</CommandEmpty>
                      <CommandGroup>
                        {(metadata?.suppliers || []).map((s: any) => (
                          <CommandItem
                            key={s.id}
                            value={s.name}
                            onSelect={() => {
                              setFormData({
                                ...formData,
                                supplierId: s.id,
                                supplierOrderId: "none",
                              });
                              setSupplierOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                formData.supplierId === s.id ? "opacity-100" : "opacity-0",
                              )}
                            />
                            {s.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>Procurement order (optional)</Label>
              <Popover open={supplierOrderOpen} onOpenChange={setSupplierOrderOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full justify-between font-normal"
                    disabled={!formData.supplierId}
                  >
                    {selectedSupplierOrder
                      ? `${selectedSupplierOrder.reference || selectedSupplierOrder.id.slice(0, 8)} • ₦${Number(selectedSupplierOrder.balance || 0).toLocaleString()} due`
                      : "Advance / no order"}
                    <ChevronsUpDown className="h-4 w-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-[var(--radix-popover-trigger-width)]" align="start">
                  <Command>
                    <CommandInput placeholder="Search order..." />
                    <CommandList>
                      <CommandEmpty>No orders with balance due.</CommandEmpty>
                      <CommandGroup>
                        <CommandItem
                          value="none"
                          onSelect={() => {
                            setFormData({ ...formData, supplierOrderId: "none", amount: "" });
                            setSupplierOrderOpen(false);
                          }}
                        >
                          Advance / no order
                        </CommandItem>
                        {supplierOrders.map((o: any) => (
                          <CommandItem
                            key={o.id}
                            value={`${o.reference || o.id} ${o.supplier || ""}`}
                            onSelect={() => {
                              setFormData({
                                ...formData,
                                supplierOrderId: o.id,
                                amount: isSupplierFullPaymentType(formData.paymentType)
                                  ? supplierOrderBalanceAmount(o)
                                  : "",
                              });
                              setSupplierOrderOpen(false);
                            }}
                          >
                            {o.reference || o.id.slice(0, 8)} — ₦{Number(o.balance || 0).toLocaleString()} due
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <Label>Payment type</Label>
              <Select
                value={formData.paymentType}
                onValueChange={(v) => {
                  setFormData({
                    ...formData,
                    paymentType: v,
                    amount:
                      isSupplierFullPaymentType(v) && selectedSupplierOrder
                        ? supplierOrderBalanceAmount(selectedSupplierOrder)
                        : "",
                  });
                }}
              >
                <SelectTrigger className="w-full" >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <IconSelectItems options={PAYMENT_TYPE_OPTIONS} />
                </SelectContent>
              </Select>
            </div>
          </>
        )}

        {(category === "TRANSPORT_FEE" || category === "FLEET_EXPENSE") && (
          <div className="space-y-2 flex flex-col justify-end md:col-span-2">
            <Label>Select Transport Trip {category === "TRANSPORT_FEE" ? "*" : "(Optional)"}</Label>
            <Popover open={transportOpen} onOpenChange={setTransportOpen}>
              <PopoverTrigger asChild className="w-full">
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={transportOpen}
                  className="w-full justify-between font-normal text-left h-auto py-2"
                >
                  <span className="flex min-w-0 items-center gap-2 pr-4">
                    <FieldIcon icon={Route} />
                    <span className="truncate">
                    {formData.transportId
                      ? (() => {
                          const t = metadata?.transports?.find((x: any) => x.id === formData.transportId);
                          if (!t) return "Select Transport Trip...";
                          const { ref, transporter, truck, destination } = getTransportLabelParts(t);
                          return `${ref} • ${transporter} • ${truck} • ${destination}`;
                        })()
                      : "Select Transport Trip..."}
                    </span>
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent 
                className="p-0" 
                style={{ width: 'var(--radix-popover-trigger-width)' }} 
                align="start"
              >
                <Command>
                  <CommandInput placeholder="Search transport by ref, transporter, truck, destination..." />
                  <CommandList>
                    <CommandEmpty>
                      {category === "TRANSPORT_FEE"
                        ? "No trips with unpaid transport fees."
                        : "No transports found."}
                    </CommandEmpty>
                    <CommandGroup>
                      {transportTripOptions.map((t: any) => {
                        const { ref, transporter, truck, destination, volume } = getTransportLabelParts(t);
                        return (
                          <CommandItem
                            key={t.id}
                            value={`${t.id} ${ref} ${transporter} ${truck} ${destination} ${t.isOneTime ? "one-time" : ""}`.toLowerCase()}
                            onSelect={() => {
                              if (formData.transportId === t.id) {
                                setFormData({ ...formData, transportId: "", transporterId: "", truckId: "", orderId: "", amount: "" });
                              } else {
                                setFormData({
                                  ...formData,
                                  transportId: t.id,
                                  transporterId: t.transporterId || "",
                                  truckId: t.truckId || "",
                                  orderId: t.orderId || "",
                                  amount: ""
                                });
                              }
                              setFeeLeg("");
                              setDeliveryId("");
                              setTransportOpen(false);
                            }}
                          >
                            <Check className={cn("mr-2 h-4 w-4 shrink-0", formData.transportId === t.id ? "opacity-100" : "opacity-0")} />
                            <div className="flex flex-col text-left">
                              <span className="font-semibold text-sm">
                                {ref} • {destination}
                              </span>
                              <span className="text-xs text-muted-foreground mt-0.5">
                                {transporter} • {truck} {volume ? `• ${volume}` : ""}
                              </span>
                            </div>
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        )}

        {category === "TRANSPORT_FEE" && formData.transportId && availableFeeLegs.length > 0 && (
          <div className="space-y-2 flex flex-col justify-end md:col-span-2">
            <Label>Transport Fee Leg *</Label>
            <Popover open={feeLegOpen} onOpenChange={setFeeLegOpen}>
              <PopoverTrigger asChild className="w-full">
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={feeLegOpen}
                  className="w-full justify-between font-normal text-left h-auto py-2"
                >
                  <span className="flex min-w-0 items-center gap-2 pr-4">
                    <FieldIcon icon={Split} />
                    <span className="truncate">
                    {feeLeg
                      ? (() => {
                          const selected = availableFeeLegs.find(
                            (l) => (l.deliveryId ? `${l.feeLeg}:${l.deliveryId}` : l.feeLeg) === feeLegSelectionKey
                          );
                          if (!selected) return "Select fee leg...";
                          if (selected.feeLeg === "FULL_TRIP") return "Full Trip";
                          const delivery = selected.deliveryId
                            ? selectedTransport?.deliveries?.find((d: any) => d.id === selected.deliveryId)
                            : null;
                          if (!delivery) return selected.label;
                          const { liters, amount } = getDeliveryVolumeAndFee(delivery);
                          const extra = formatVolumeAndFee(liters, amount);
                          return extra ? `${selected.label} • ${extra}` : selected.label;
                        })()
                      : formData.transportId
                        ? "Select fee leg..."
                        : "Select transport first"}
                    </span>
                  </span>
                  <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                className="p-0"
                style={{ width: 'var(--radix-popover-trigger-width)' }}
                align="start"
              >
                <Command>
                  <CommandInput placeholder="Search fee leg..." />
                  <CommandList>
                    <CommandEmpty>No unpaid fee legs.</CommandEmpty>
                    <CommandGroup>
                      {availableFeeLegs.map((leg) => {
                        const key = leg.deliveryId ? `${leg.feeLeg}:${leg.deliveryId}` : leg.feeLeg;
                        const delivery = leg.deliveryId
                          ? selectedTransport?.deliveries?.find((d: any) => d.id === leg.deliveryId)
                          : null;
                        const stats = delivery ? getDeliveryVolumeAndFee(delivery) : null;
                        const volumeFee = stats ? formatVolumeAndFee(stats.liters, stats.amount) : "";
                        const isFullTrip = leg.feeLeg === "FULL_TRIP";
                        return (
                          <CommandItem
                            key={key}
                            value={`${leg.label} ${key} ${isFullTrip ? "full trip" : ""} ${volumeFee}`}
                            onSelect={() => {
                              setFeeLeg(leg.feeLeg);
                              setDeliveryId(leg.deliveryId || "");
                              setFeeLegOpen(false);
                            }}
                          >
                            <Check className={cn("mr-2 h-4 w-4 shrink-0", feeLegSelectionKey === key ? "opacity-100" : "opacity-0")} />
                            <div className="flex flex-col text-left">
                              <span className="font-semibold text-sm">
                                {isFullTrip ? "Full Trip" : leg.label}
                              </span>
                              <span className="text-xs text-muted-foreground mt-0.5">
                                {isFullTrip
                                  ? `Pays origin, depot, and all destinations together • ₦${leg.remaining.toLocaleString()} remaining`
                                  : volumeFee
                                    ? `${volumeFee} • ₦${leg.remaining.toLocaleString()} remaining`
                                    : `₦${leg.remaining.toLocaleString()} remaining`}
                              </span>
                            </div>
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        )}

        {(category === "FLEET_EXPENSE" || category === "TRANSPORT_FEE") && !hasPrefilledTransporter && (
          <div className="space-y-2 flex flex-col justify-end">
            <Label>Transporter {category === "TRANSPORT_FEE" ? "*" : ""}</Label>
            <Popover open={transporterOpen} onOpenChange={setTransporterOpen}>
              <PopoverTrigger asChild className="w-full">
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={transporterOpen}
                  className="w-full justify-between font-normal"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FieldIcon icon={UserRound} />
                    <span className="truncate">
                      {formData.transporterId
                        ? metadata?.transporters?.find((t: any) => t.id === formData.transporterId)?.name
                        : "Select Transporter..."}
                    </span>
                  </span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent 
                className="p-0" 
                style={{ width: 'var(--radix-popover-trigger-width)' }} 
                align="start"
              >
                <Command>
                  <CommandInput placeholder="Search transporter..." />
                  <CommandList>
                    <CommandEmpty>No transporters found.</CommandEmpty>
                    <CommandGroup>
                      {metadata?.transporters?.map((t: any) => (
                        <CommandItem
                          key={t.id}
                          value={t.name}
                          onSelect={() => {
                            setFormData({ ...formData, transporterId: formData.transporterId === t.id ? "" : t.id });
                            setTransporterOpen(false);
                          }}
                        >
                          <Check className={cn("mr-2 h-4 w-4", formData.transporterId === t.id ? "opacity-100" : "opacity-0")} />
                          {t.name}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        )}

        {(category === "FLEET_EXPENSE" || category === "TRANSPORT_FEE") && (
          <>
            {!hasPrefilledTruck && (
              <div className="space-y-2 flex flex-col justify-end">
                <Label>Truck (Optional)</Label>
                <Popover open={truckOpen} onOpenChange={setTruckOpen}>
                  <PopoverTrigger asChild className="w-full">
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={truckOpen}
                      className="w-full justify-between font-normal"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FieldIcon icon={Truck} />
                        <span className="truncate">
                          {formData.truckId
                            ? (() => {
                                const t = metadata?.trucks?.find((t: any) => t.id === formData.truckId);
                                return t ? `${t.name} - ${t.truckNumber || t.plateNumber}` : "Select Truck...";
                              })()
                            : "Select Truck..."}
                        </span>
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search truck..." />
                      <CommandList>
                        <CommandEmpty>No trucks found.</CommandEmpty>
                        <CommandGroup>
                          {metadata?.trucks?.map((t: any) => (
                            <CommandItem
                              key={t.id}
                              value={`${t.name} ${t.truckNumber}`}
                              onSelect={() => {
                                setFormData({ ...formData, truckId: formData.truckId === t.id ? "" : t.id });
                                setTruckOpen(false);
                              }}
                            >
                              <Check className={cn("mr-2 h-4 w-4", formData.truckId === t.id ? "opacity-100" : "opacity-0")} />
                              {t.name} - {t.truckNumber}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            )}
            {!hasPrefilledOrder && (
              <div className="space-y-2 flex flex-col justify-end">
                <Label>Order (Optional)</Label>
                <Popover open={orderOpen} onOpenChange={setOrderOpen}>
                  <PopoverTrigger asChild className="w-full">
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={orderOpen}
                      className="w-full justify-between font-normal"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FieldIcon icon={ClipboardList} />
                        <span className="truncate">
                          {formData.orderId
                            ? (() => {
                                const o = metadata?.orders?.find((o: any) => o.id === formData.orderId);
                                return o ? (o.reference || o.id.substring(0,8)) : "Select Order...";
                              })()
                            : "Select Order..."}
                        </span>
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search order..." />
                      <CommandList>
                        <CommandEmpty>No orders found.</CommandEmpty>
                        <CommandGroup>
                          {metadata?.orders?.map((o: any) => (
                            <CommandItem
                              key={o.id}
                              value={o.reference || o.id}
                              onSelect={() => {
                                setFormData({ ...formData, orderId: formData.orderId === o.id ? "" : o.id });
                                setOrderOpen(false);
                              }}
                            >
                              <Check className={cn("mr-2 h-4 w-4", formData.orderId === o.id ? "opacity-100" : "opacity-0")} />
                              {o.reference || o.id.substring(0,8)}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            )}
          </>
        )}

        <div className="space-y-2">
          <Label>Amount Paid (₦) *</Label>
          <FormattedNumberInput 
            required
            value={formData.amount}
            onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
            placeholder="e.g. 50000"
            prefixIcon={<FieldIcon icon={Banknote} />}
            prefixText="₦"
          />
        </div>

        <div className="space-y-2">
          <Label>Payment Method *</Label>
          <Select 
            value={formData.paymentMethod} 
            onValueChange={(val) => setFormData({ ...formData, paymentMethod: val })}
            required
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select Payment Method" />
            </SelectTrigger>
            <SelectContent position="popper">
              <IconSelectItems options={OUTGOING_PAYMENT_METHOD_OPTIONS} />
            </SelectContent>
          </Select>
        </div>

        {formData.paymentMethod !== "CASH" &&
          (category !== "PAYROLL" || formData.paymentMethod !== "DEPOSIT") && (
          <div className="space-y-2">
            <Label>
              {category === "PAYROLL" ? "Station bank account *" : "Paying Bank Account *"}
            </Label>
            <Popover open={bankOpen} onOpenChange={setBankOpen}>
              <PopoverTrigger asChild className="w-full">
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={bankOpen}
                  className="h-9 w-full justify-between font-normal"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    <FieldIcon icon={Landmark} />
                    <span className="truncate">
                    {formData.bankAccountId
                      ? (() => {
                          const account = activeBankAccounts.find((a: any) => a.id === formData.bankAccountId);
                          return account
                            ? `${account.accountName ? account.accountName + " - " : ""}${account.bankName}`
                            : "Select Bank Account...";
                        })()
                      : category === "PAYROLL" && formData.stationId && activeBankAccounts.length === 0
                        ? "No bank accounts assigned to station"
                        : "Select Bank Account..."}
                    </span>
                  </span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent 
                className="p-0" 
                style={{ width: 'var(--radix-popover-trigger-width)' }} 
                align="start"
              >
                <Command>
                  <CommandInput placeholder="Search bank account..." />
                  <CommandList>
                    <CommandEmpty>No bank accounts found.</CommandEmpty>
                    <CommandGroup>
                      {activeBankAccounts.map((account: any) => (
                        <CommandItem
                          key={account.id}
                          value={`${account.bankName} ${account.accountName || ""} ${account.accountNumber}`}
                          onSelect={() => {
                            setFormData({ ...formData, bankAccountId: account.id });
                            setBankOpen(false);
                          }}
                          data-checked={formData.bankAccountId === account.id}
                        >
                          <div className="flex flex-col text-left">
                            <span className="font-semibold text-sm">{account.bankName}</span>
                            <span className="text-xs text-muted-foreground mt-0.5">
                              {account.accountName ? account.accountName + " • " : ""}{account.accountNumber}
                            </span>
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        )}

        <div className="space-y-2">
          <Label>Transaction Reference</Label>
          <InputGroup>
            <InputGroupAddon>
              <FieldIcon icon={Hash} />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              value={formData.reference}
              onChange={(e) => setFormData({ ...formData, reference: e.target.value })}
              placeholder="e.g. TXN-12345 (Optional)"
            />
          </InputGroup>
        </div>

        <div className="space-y-2 md:col-span-2">
          <Label>Description / Purpose {category !== "TRANSPORT_FEE" ? "*" : ""}</Label>
          <InputGroup>
            <InputGroupAddon>
              <FieldIcon icon={AlignLeft} />
            </InputGroupAddon>
            <InputGroupInput
              list="expense-descriptions"
              required={category !== "TRANSPORT_FEE"}
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Select or type a purpose..."
            />
          </InputGroup>
          <datalist id="expense-descriptions">
            <option value="Fuel Purchase" />
            <option value="Vehicle Maintenance & Repair" />
            <option value="Driver Allowance" />
            <option value="Toll Gate Fee" />
            <option value="Local Government Ticket" />
            <option value="Tyre Repair / Replacement" />
            <option value="Police / Security Checkpoint" />
            <option value="Union Dues / NUPENG" />
            <option value="Office Supplies" />
            <option value="Transport Fee Payout" />
          </datalist>
        </div>

        <div className="space-y-2 md:col-span-2">
        <Label>Attach Proof</Label>
          <div className="relative">
            <div
              className="relative flex min-h-48 flex-col items-center justify-center overflow-hidden rounded-xl border border-input border-dashed p-4 transition-colors has-[input:focus]:border-ring has-[input:focus]:ring-[3px] has-[input:focus]:ring-ring/50 data-[dragging=true]:bg-accent/50"
              data-dragging={isDragging || undefined}
              onDragEnter={handleDragEnter}
              onDragLeave={handleDragLeave}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
            >
              <input {...getInputProps()} aria-label="Upload receipt file" className="sr-only" disabled={uploading} />
              
              {uploading ? (
                <div className="flex flex-col items-center justify-center p-4">
                   <Loader2 className="size-8 animate-spin text-muted-foreground mb-4" />
                   <p className="text-sm font-medium">Uploading receipt...</p>
                </div>
              ) : previewUrl ? (
                <FilePreviewTrigger
                  fileUrl={previewUrl}
                  fileName={displayFileName}
                  className="absolute inset-0 flex items-center justify-center p-4 bg-background cursor-pointer group"
                >
                  {isPdf ? (
                    <div className="flex flex-col items-center justify-center text-center p-2">
                      <div className="mb-2 flex size-14 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-105">
                        <FileText className="size-8" />
                      </div>
                      <p className="text-sm font-medium text-foreground max-w-[240px] truncate mb-1">
                        {displayFileName}
                      </p>
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground font-medium mb-2">
                        PDF Document
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-primary group-hover:underline">
                        <Eye className="size-3" /> Preview Document
                      </span>
                    </div>
                  ) : (
                    <div className="relative flex size-full items-center justify-center">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        alt={displayFileName}
                        className="mx-auto max-h-full rounded object-contain transition-transform duration-200 group-hover:scale-102"
                        src={previewUrl}
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition-opacity group-hover:opacity-100 rounded-lg">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1.5 text-xs font-semibold shadow-md backdrop-blur-sm">
                          <Eye className="size-3.5" /> Preview Receipt
                        </span>
                      </div>
                    </div>
                  )}
                </FilePreviewTrigger>
              ) : (
                <div className="flex flex-col items-center justify-center px-4 py-3 text-center">
                  <div aria-hidden="true" className="mb-2 flex size-11 shrink-0 items-center justify-center rounded-full border bg-background">
                    <UploadIcon className="size-4 opacity-60" />
                  </div>
                  <p className="mb-1.5 font-medium text-sm">Drop your receipt here</p>
                  <p className="text-muted-foreground text-xs">PDF, PNG, JPG or WEBP (max. {maxSizeMB}MB)</p>
                  <Button className="mt-4" onClick={openFileDialog} variant="outline" type="button">
                    <UploadIcon aria-hidden="true" className="-ms-1 size-4 opacity-60" /> Select file
                  </Button>
                </div>
              )}
            </div>

            {previewUrl && !uploading && (
              <div className="absolute top-4 right-4 z-50">
                <button
                  aria-label="Remove receipt"
                  className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white outline-none transition-[color,box-shadow] hover:bg-black/80 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onClick={() => {
                     removeFile(files[0]?.id);
                     setFormData((prev) => ({ ...prev, receiptUrl: "" }));
                  }}
                  type="button"
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </button>
              </div>
            )}
          </div>

          {(uploadErrors.length > 0 || uploadError) && (
            <div className="flex items-center gap-1 text-destructive text-xs mt-2" role="alert">
              <AlertCircleIcon className="size-3 shrink-0" />
              <span>{uploadErrors[0] || uploadError}</span>
            </div>
          )}
        </div>
        </div>

      <div className="flex justify-end pt-2">
            <Button 
              type="submit" 
              disabled={submitting}
              className="h-10 rounded-full px-6 gap-2"
            >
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
    <div className="sticky top-6 rounded-lg border border-border/60 bg-card overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/60">
        <h3 className="font-medium text-sm">Payment Summary</h3>
        {Number(formData.amount) > 0 && (
          <span className="text-sm font-semibold tabular-nums">₦{Number(formData.amount).toLocaleString()}</span>
        )}
      </div>

      <div>
      {selectedTransport && category === "TRANSPORT_FEE" ? (
        <>
          <SummaryRow
            label="Trip / Order"
            value={
              selectedTransport.order?.reference ||
              (selectedTransport.orderId ? `Order #${selectedTransport.orderId.slice(0, 8)}` : `Trip #${selectedTransport.id.slice(0, 8)}`)
            }
          />
          <SummaryRow
            label="Transporter"
            value={
              (selectedTransport.isOneTime ? selectedTransport.oneTimeTransporterName : selectedTransport.transporter?.name) ||
              selectedTransport.oneTimeTransporterName ||
              selectedTransport.transporter?.name ||
              "Ad-hoc Transporter"
            }
          />
          <SummaryRow
            label="Truck"
            value={
              (selectedTransport.isOneTime ? selectedTransport.oneTimeTruckPlate : (selectedTransport.truck?.plateNumber || selectedTransport.truck?.name)) ||
              selectedTransport.oneTimeTruckPlate ||
              selectedTransport.truck?.plateNumber ||
              selectedTransport.truck?.name ||
              "Unassigned Truck"
            }
          />
          <SummaryRow label="Destination" value={selectedTransport.destination || "Direct"} />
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
          {feeLeg && (
            <SummaryRow
              label="Remaining for leg"
              value={`₦${getRemainingForLeg(
                selectedTransport,
                selectedTransport.transactions || [],
                feeLeg,
                {
                  deliveryId: feeLeg === "PRIMARY_TO_SUBSEQUENT" ? (deliveryId || selectedDeliveries[0]?.id) : undefined,
                  originToDepotFee,
                }
              ).toLocaleString()}`}
              emphasis
            />
          )}
        </>
      ) : selectedTransport ? (
        <>
          <SummaryRow
            label="Trip / Order"
            value={
              selectedTransport.order?.reference ||
              (selectedTransport.orderId ? `Order #${selectedTransport.orderId.slice(0, 8)}` : `Trip #${selectedTransport.id.slice(0, 8)}`)
            }
          />
          <SummaryRow
            label="Transporter"
            value={
              (selectedTransport.isOneTime ? selectedTransport.oneTimeTransporterName : selectedTransport.transporter?.name) ||
              selectedTransport.oneTimeTransporterName ||
              selectedTransport.transporter?.name ||
              "Ad-hoc Transporter"
            }
          />
          <SummaryRow
            label="Truck"
            value={
              (selectedTransport.isOneTime ? selectedTransport.oneTimeTruckPlate : (selectedTransport.truck?.plateNumber || selectedTransport.truck?.name)) ||
              selectedTransport.oneTimeTruckPlate ||
              selectedTransport.truck?.plateNumber ||
              selectedTransport.truck?.name ||
              "Unassigned Truck"
            }
          />
          <SummaryRow label="Destination" value={selectedTransport.destination || "Direct"} />
        </>
      ) : category === "SUPPLIER_PAYMENT" ? (
        <>
          <SummaryRow label="Supplier" value={selectedSupplier?.name || "—"} />
          <SummaryRow
            label="Order"
            value={
              selectedSupplierOrder
                ? selectedSupplierOrder.reference || selectedSupplierOrder.id.slice(0, 8)
                : "Advance / no order"
            }
          />
          {selectedSupplierOrder ? (
            <>
              <SummaryRow
                label="Billable volume"
                value={`${Number(
                  selectedSupplierOrder.billableLiters ?? selectedSupplierOrder.litersOrdered,
                ).toLocaleString()} L`}
              />
              {Number(selectedSupplierOrder.hasReceipt ? selectedSupplierOrder.litersReceived : 0) > 0 ? (
                <SummaryRow
                  label="Received so far"
                  value={`${Number(selectedSupplierOrder.litersReceived).toLocaleString()} L`}
                />
              ) : null}
              {Number(selectedSupplierOrder.supplierShortageLiters || 0) > 0 ? (
                <SummaryRow
                  label="Shortage"
                  value={`${Number(selectedSupplierOrder.supplierShortageLiters).toLocaleString()} L`}
                />
              ) : null}
              <SummaryRow
                label="Total payable"
                value={`₦${Number(selectedSupplierOrder.totalPayable || 0).toLocaleString()}`}
              />
              <SummaryRow
                label="Remaining"
                value={`₦${Number(selectedSupplierOrder.balance || 0).toLocaleString()}`}
                emphasis
              />
            </>
          ) : (
            <SummaryRow label="Deposit balance" value={`₦${Number(selectedSupplier?.depositBalance || 0).toLocaleString()}`} />
          )}
        </>
      ) : category ? (
        <div className="px-4 py-6 text-center">
          <p className="text-sm text-muted-foreground font-medium">{categoryMeta?.title}</p>
          <p className="text-xs text-muted-foreground/70 mt-1">Fill in the financial details to complete this payment.</p>
        </div>
      ) : (
        <div className="px-4 py-6 text-center">
          <p className="text-sm text-muted-foreground font-medium">No Category Selected</p>
          <p className="text-xs text-muted-foreground/70 mt-1">Choose an expense category to see relevant payment details here.</p>
        </div>
      )}

      {(formData.paymentMethod || selectedBank) && (
        <>
          <SummaryRow label="Method" value={formData.paymentMethod.replace(/_/g, " ")} />
          {selectedBank && <SummaryRow label="From Account" value={selectedBank.bankName} />}
        </>
      )}
      </div>
    </div>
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
