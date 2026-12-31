"use client";

import type { DataTableProps } from "@/components/data-table";
import {
  DataTableFilterDrawer,
  type FilterConfig,
} from "@/components/data-table-filter-drawer";
import {
  Building2,
  Droplet,
  FileText,
  LayoutGrid,
  List,
  MoreHorizontal,
  PackageCheck,
  Pencil,
  Printer,
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  CircleDot,
  Clock,
  Scale,
  Search,
  Wallet,
} from "lucide-react";
export type DeliveriesListView = "all" | "stations" | "b2b";
import { DeliveryCollectionProgressRing } from "@/components/fleet/delivery-collection-progress-ring";
import { BadgePercentIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { format, formatDistanceToNow } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { apiPatch } from "@/lib/client/api";
import { useRouter, useSearchParams } from "next/navigation";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { Input } from "@/components/ui/input";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { toast } from "sonner";

export type SaleRow = {
  id: string;
  stationId?: string | null;
  customerName: string;
  transportDetails: string;
  litersDespatched: number;
  litersReceived: number | null;
  litersReturned: number;
  shortageDeducted: boolean;
  variance: number | null;
  amountPerLiter: number;
  totalExpectedAmount: number;
  paymentReceived: number;
  status: string;
  transactionCount: number;
  createdAt: string;
  isExternalClient: boolean;
  volumeUnit: string;
  transportId?: string | null;
  transportStatus?: string | null;
  transportRate?: number;
  purchasePricePerLitre?: number;
  loadingCostPerLitre?: number;
  shortageParty?: "TRANSPORTER" | "SUPPLIER" | "UNCONFIGURED";
  stationWaybills?: {
    id: string;
    waybillNumber: string;
    receivedAmount: number;
    expectedRevenue: number | null;
    collectionStatus: "balanced" | "debt" | "none";
    balanceDue: number;
  }[];
};

type StatusTone = {
  label: string;
  text: string;
  dot: string;
  surface: string;
  border: string;
};

const DELIVERY_PAYMENT_STATUS: Record<string, StatusTone> = {
  CLEARED: {
    label: "Cleared",
    text: "text-emerald-700 dark:text-emerald-400",
    dot: "bg-emerald-600 dark:bg-emerald-400",
    surface: "bg-emerald-50/80 dark:bg-emerald-950/30",
    border: "border-emerald-200/80 dark:border-emerald-800/60",
  },
  PART_PAID: {
    label: "Part paid",
    text: "text-amber-700 dark:text-amber-400",
    dot: "bg-amber-600 dark:bg-amber-400",
    surface: "bg-amber-50/80 dark:bg-amber-950/30",
    border: "border-amber-200/80 dark:border-amber-800/60",
  },
  UNPAID: {
    label: "Unpaid",
    text: "text-rose-700 dark:text-rose-400",
    dot: "bg-rose-600 dark:bg-rose-400",
    surface: "bg-rose-50/80 dark:bg-rose-950/30",
    border: "border-rose-200/80 dark:border-rose-800/60",
  },
  OVERDUE: {
    label: "Overdue",
    text: "text-rose-800 dark:text-rose-300",
    dot: "bg-rose-700 dark:bg-rose-300",
    surface: "bg-rose-50 dark:bg-rose-950/40",
    border: "border-rose-300 dark:border-rose-700/70",
  },
};

function formatDeliveryNaira(value: number) {
  return `₦${value.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function DeliveryPaymentStatusBadge({ status }: { status: string }) {
  const tone =
    DELIVERY_PAYMENT_STATUS[status] ?? {
      label: status.replace(/_/g, " ").toLowerCase(),
      text: "text-muted-foreground",
      dot: "bg-muted-foreground",
      surface: "bg-muted/40",
      border: "border-border",
    };

  return (
    <Badge
      variant="outline"
      className={cn(
        "h-[22px] gap-1.5 rounded-md px-2 text-[11px] font-medium capitalize tracking-normal shadow-none",
        tone.text,
        tone.surface,
        tone.border
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", tone.dot)} aria-hidden />
      {tone.label}
    </Badge>
  );
}

function DeliveryRowActions({ row }: { row: SaleRow }) {
  const router = useRouter();

  const isTransportFinalized =
    row.transportStatus === "COMPLETED" || row.transportStatus === "CANCELLED";

  // Dialog open state
  const [openReceive, setOpenReceive] = useState(false);

  // Receive Dialog State
  const [litersReceived, setLitersReceived] = useState(row.litersReceived?.toString() || "");
  const [confirmShortage, setConfirmShortage] = useState(false);
  const [isReceiving, setIsReceiving] = useState(false);
  const [receiveError, setReceiveError] = useState<string | null>(null);

  const unit = row.volumeUnit || "L";
  const isAlreadyReceived = row.litersReceived !== null;
  const numReceived = litersReceived.trim() !== "" ? Number(litersReceived) : null;
  const hasReceivedInput = numReceived !== null && !isNaN(numReceived);
  const variance = hasReceivedInput ? row.litersDespatched - numReceived : null;
  const isSuccess = hasReceivedInput && variance === 0;
  const isShortage = hasReceivedInput && variance !== null && variance > 0;
  const remainingVolume = hasReceivedInput
    ? Math.max(0, variance ?? 0)
    : row.litersDespatched;

  const handleOpenReceive = () => {
    if (isTransportFinalized) {
      toast.error("Cannot edit delivery because the transport is finalized and marked as completed.");
      return;
    }
    setLitersReceived(row.litersReceived?.toString() || "");
    const hasVariance =
      row.litersReceived !== null && row.litersDespatched > row.litersReceived;
    setConfirmShortage(hasVariance && row.shortageDeducted);
    setReceiveError(null);
    setOpenReceive(true);
  };

  const handleReceive = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isTransportFinalized) {
      setReceiveError("Cannot edit delivery because the transport is finalized and marked as completed.");
      return;
    }
    if (
      litersReceived.trim() === "" ||
      isNaN(Number(litersReceived)) ||
      Number(litersReceived) < 0
    ) {
      setReceiveError("Please enter a valid received volume (0 or greater).");
      return;
    }

    setIsReceiving(true);
    setReceiveError(null);

    const isShort = variance !== null && variance > 0;
    const finalShortageDeducted = isShort ? confirmShortage : true;

    if (isShort && finalShortageDeducted && row.shortageParty === "UNCONFIGURED") {
      setReceiveError(
        "Configure the supplier type (Local or Depot) before marking this delivery shortage as deductible."
      );
      return;
    }

    const res = await apiPatch(`/api/tenant/fleet/deliveries/${row.id}`, {
      litersReceived: Number(litersReceived),
      litersReturned: 0,
      shortageDeducted: finalShortageDeducted,
    });

    setIsReceiving(false);

    if (res.error) {
      setReceiveError(res.error.message);
      toast.error(res.error.message);
    } else {
      toast.success(
        isAlreadyReceived
          ? "Delivery received volume updated successfully."
          : "Delivery confirmed and received successfully."
      );
      setOpenReceive(false);
      router.refresh();
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            onClick={(e) => e.stopPropagation()}
            title="Actions"
          >
            <MoreHorizontal className="h-4 w-4" />
            <span className="sr-only">Open actions</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
          {row.isExternalClient && (
            <DropdownMenuItem
              onClick={handleOpenReceive}
              disabled={isTransportFinalized}
              className={isTransportFinalized ? "opacity-50 cursor-not-allowed" : ""}
            >
              {isAlreadyReceived ? (
                <Pencil className="w-4 h-4 mr-2 text-muted-foreground" />
              ) : (
                <PackageCheck className="w-4 h-4 mr-2 text-emerald-600" />
              )}
              <span>{isAlreadyReceived ? "Edit Receipt" : "Receive Delivery"}</span>
              {isTransportFinalized && (
                <span className="ml-auto text-[10px] text-muted-foreground font-medium">Locked</span>
              )}
            </DropdownMenuItem>
          )}

          {row.isExternalClient && <DropdownMenuSeparator />}

          <DropdownMenuItem asChild>
            <Link href={`/admin/deliveries/${row.id}/waybill`}>
              <Printer className="w-4 h-4 mr-2 text-muted-foreground" />
              <span>Print Waybill</span>
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild>
            <Link href={`/admin/deliveries/${row.id}/print`}>
              <FileText className="w-4 h-4 mr-2 text-muted-foreground" />
              <span>Print Invoice</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Receive / Edit Sales Delivery Dialog */}
      <Dialog
        open={openReceive && !isTransportFinalized}
        onOpenChange={(val) => {
          if (!isReceiving && !isTransportFinalized) setOpenReceive(val);
        }}
      >
        <DialogContent
          onClick={(e) => e.stopPropagation()}
          className="sm:max-w-lg lg:max-w-[540px]"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PackageCheck className="w-5 h-5 text-emerald-600" />
              {isAlreadyReceived ? "Update Delivery Receipt" : "Receive Sales Delivery"}
            </DialogTitle>
            <DialogDescription>
              Record confirmed volume delivered to external client{" "}
              <strong className="text-foreground">{row.customerName}</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Two inputs on the same row: Dispatched Volume & Remaining to be Received */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Dispatched Volume
                </Label>
                <div className="relative">
                  <Input
                    readOnly
                    disabled
                    value={`${row.litersDespatched.toLocaleString()} ${unit}`}
                    className="h-9 bg-muted/50 cursor-not-allowed font-medium text-foreground text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Remaining to Receive
                </Label>
                <div className="relative">
                  <Input
                    readOnly
                    disabled
                    value={`${remainingVolume.toLocaleString()} ${unit}`}
                    className={cn(
                      "h-9 cursor-not-allowed font-medium pr-8 text-xs",
                      isSuccess
                        ? "bg-emerald-50/60 text-emerald-950 border-emerald-300 dark:bg-emerald-950/20 dark:text-emerald-300 dark:border-emerald-800"
                        : isShortage
                        ? "bg-amber-50/60 text-amber-950 border-amber-300 dark:bg-amber-950/20 dark:text-amber-300 dark:border-amber-800"
                        : "bg-muted/50 text-foreground"
                    )}
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                    {isSuccess ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : isShortage ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                    ) : (
                      <Clock className="w-4 h-4 text-muted-foreground" />
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Received Volume input below */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor={`received-${row.id}`} className="text-xs font-semibold">
                  Received Volume ({unit})
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px] text-primary hover:text-primary hover:bg-primary/10"
                  onClick={() => {
                    setLitersReceived(row.litersDespatched.toString());
                    if (receiveError) setReceiveError(null);
                  }}
                >
                  Match Dispatched ({row.litersDespatched.toLocaleString()} {unit})
                </Button>
              </div>

              <FormattedNumberInput
                id={`received-${row.id}`}
                min="0"
                placeholder={`e.g. ${row.litersDespatched}`}
                value={litersReceived}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  setLitersReceived(e.target.value);
                  setConfirmShortage(false);
                  if (receiveError) setReceiveError(null);
                }}
                prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />}
              />
            </div>

            {/* Single alert if completed or variance shortage/overage */}
            {hasReceivedInput && (
              <>
                {isSuccess ? (
                  <Alert className="border-emerald-200 bg-emerald-50 text-emerald-900 py-2.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <AlertTitle className="text-xs font-semibold mb-0">
                      Delivery Fully Received (Zero Variance)
                    </AlertTitle>
                  </Alert>
                ) : isShortage ? (
                  <Alert className="border-amber-200 bg-amber-50 text-amber-900 py-2.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <AlertTitle className="text-xs font-semibold mb-0">
                      Shortage of {variance!.toLocaleString()} {unit} Detected
                    </AlertTitle>
                  </Alert>
                ) : variance !== null && variance < 0 ? (
                  <Alert className="border-blue-200 bg-blue-50 text-blue-900 py-2.5">
                    <CheckCircle2 className="h-4 w-4 text-blue-600 shrink-0" />
                    <AlertTitle className="text-xs font-semibold mb-0">
                      Overage: +{Math.abs(variance).toLocaleString()} {unit} Received
                    </AlertTitle>
                  </Alert>
                ) : null}
              </>
            )}

            {isShortage && variance !== null && (
              <div className="space-y-3 pt-1">
                {!confirmShortage ? (
                  <div className="p-3 rounded-lg border border-blue-500/20 bg-blue-500/10 text-xs text-blue-950 dark:text-blue-200">
                    <p className="font-medium text-blue-800 dark:text-blue-300">
                      {variance.toLocaleString()} {unit} remains pending (on truck / awaiting receipt). No
                      shortage charge until you confirm below.
                    </p>
                  </div>
                ) : null}

                <div className="flex items-start gap-2.5">
                  <Checkbox
                    id={`confirm-shortage-${row.id}`}
                    checked={confirmShortage}
                    onCheckedChange={(checked) => {
                      setConfirmShortage(checked === true);
                      if (receiveError) setReceiveError(null);
                    }}
                  />
                  <Label
                    htmlFor={`confirm-shortage-${row.id}`}
                    className="text-xs font-semibold leading-snug cursor-pointer"
                  >
                    Confirm deductible shortage ({variance.toLocaleString()} {unit})
                  </Label>
                </div>

                {confirmShortage ? (
                  <div className="p-3 rounded-lg border border-rose-500/20 bg-rose-500/10 text-xs text-rose-950 dark:text-rose-200 space-y-2">
                    {row.shortageParty === "UNCONFIGURED" ? (
                      <p className="flex items-center gap-2 font-medium">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        Set the supplier type (Local or Depot) before charging this shortage.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 font-medium">
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>
                              {row.shortageParty === "SUPPLIER"
                                ? "Deducted from the supplier amount"
                                : "Deducted from the transporter"}
                            </span>
                          </div>
                          <span className="font-mono font-bold text-rose-700 dark:text-rose-400 text-sm">
                            −₦
                            {(
                              (variance || 0) *
                              ((row.purchasePricePerLitre || 0) + (row.loadingCostPerLitre || 0) ||
                                (row.shortageParty === "TRANSPORTER" ? row.transportRate || 0 : 0))
                            ).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[11px] leading-snug text-rose-900/80 dark:text-rose-200/80">
                          {row.shortageParty === "SUPPLIER"
                            ? "Local supplier. The supplier bill uses the litres received. The transporter fee is not reduced."
                            : "Depot supplier. This shortage is taken from the transporter fee, not the supplier bill."}
                        </p>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )}

            {receiveError && (
              <p className="text-xs font-medium text-destructive">{receiveError}</p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setOpenReceive(false)}
              disabled={isReceiving}
            >
              Cancel
            </Button>
            <Button
              onClick={handleReceive}
              disabled={isReceiving || litersReceived.trim() === ""}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {isReceiving ? (
                <SpinnerEllipsis />
              ) : isAlreadyReceived ? (
                "Save Changes"
              ) : (
                "Confirm Receipt"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Meta({
  icon: Icon,
  children,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2 text-sm", className)}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

function VarianceMeta({ row }: { row: SaleRow }) {
  const variance = row.variance;
  const unit = row.volumeUnit || "L";
  if (variance === null) {
    return (
      <Meta icon={Scale} className="text-muted-foreground">
        Variance pending
      </Meta>
    );
  }
  if (variance === 0) {
    return (
      <Meta icon={Scale} className="text-emerald-600 dark:text-emerald-400">
        Balanced
      </Meta>
    );
  }
  const shortage = variance > 0;
  return (
    <Meta
      icon={Scale}
      className={cn(
        "font-mono tabular-nums",
        shortage ? "text-rose-600 dark:text-rose-400" : "text-sky-600 dark:text-sky-400"
      )}
    >
      {shortage ? "−" : "+"}
      {Math.abs(variance).toLocaleString()} {unit} {shortage ? "short" : "over"}
    </Meta>
  );
}

function PaymentStateIcon({ status }: { status: string }) {
  if (status === "CLEARED") return <CheckCircle2 className="size-4 shrink-0 text-emerald-500" aria-hidden />;
  if (status === "OVERDUE") return <AlertTriangle className="size-4 shrink-0 text-rose-500" aria-hidden />;
  if (status === "PART_PAID") return <CircleDot className="size-4 shrink-0 text-amber-500" aria-hidden />;
  return <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

function DeliveryTrackerRow({ row, view }: { row: SaleRow; view: DeliveriesListView }) {
  const unit = row.volumeUnit || "L";
  const date = new Date(row.createdAt);
  const isStation = !!row.stationId;
  const waybills = row.stationWaybills ?? [];
  return (
    <li>
      <div className="grid items-center gap-x-6 gap-y-3 px-2 py-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_auto]">
        {/* Customer / station + route */}
        <div className="flex min-w-0 gap-3">
          <div className="flex flex-col items-center gap-1 pt-0.5">
            <PaymentStateIcon status={row.status} />
            <span className="h-full min-h-3 w-px border-l border-dashed border-border" />
            {isStation ? (
              <Building2 className="size-4 text-muted-foreground" />
            ) : (
              <HugeiconsIcon icon={BadgePercentIcon} size={16} strokeWidth={2} className="text-muted-foreground" />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Link
                href={`/admin/deliveries/${row.id}`}
                className="truncate text-sm font-semibold hover:underline"
                title={row.customerName}
              >
                {row.customerName}
              </Link>
              <DeliveryPaymentStatusBadge status={row.status} />
            </div>
            <span className="truncate text-sm text-muted-foreground" title={row.transportDetails}>
              {row.transportDetails}
            </span>
          </div>
        </div>

        {/* Volumes */}
        <div className="flex flex-col gap-1.5">
          <Meta icon={Droplet} className="font-mono tabular-nums">
            {row.litersDespatched.toLocaleString()} {unit}{" "}
            <span className="font-sans text-muted-foreground">dispatched</span>
          </Meta>
          {row.litersReceived == null ? (
            <Meta icon={PackageCheck} className="text-muted-foreground">
              Receipt pending
            </Meta>
          ) : (
            <Meta icon={PackageCheck} className="font-mono tabular-nums">
              {row.litersReceived.toLocaleString()} {unit}{" "}
              <span className="font-sans text-muted-foreground">received</span>
            </Meta>
          )}
        </div>

        {/* Date + variance */}
        <div className="flex flex-col gap-1.5">
          <Meta icon={CalendarClock}>
            {format(date, "MMM d, yyyy")}{" "}
            <span suppressHydrationWarning className="text-muted-foreground">
              {formatDistanceToNow(date, { addSuffix: true })}
            </span>
          </Meta>
          <VarianceMeta row={row} />
        </div>

        {/* Money */}
        <div className="flex flex-col gap-1.5">
          <Meta icon={Banknote} className="font-mono tabular-nums">
            {formatDeliveryNaira(row.totalExpectedAmount)}{" "}
            <span className="font-sans text-muted-foreground">
              {view === "stations" || isStation ? "fleet sale" : "expected"}
            </span>
          </Meta>
          {isStation && waybills.length > 0 ? (
            <div className="flex flex-col gap-1">
              {waybills.map((waybill) => {
                const expected = waybill.expectedRevenue ?? 0;
                const percent =
                  waybill.collectionStatus === "balanced"
                    ? 100
                    : expected > 0
                      ? Math.min(100, (waybill.receivedAmount / expected) * 100)
                      : 0;
                return (
                  <DeliveryCollectionProgressRing
                    key={waybill.id}
                    collected={waybill.receivedAmount}
                    remaining={waybill.balanceDue}
                    percent={percent}
                  />
                );
              })}
            </div>
          ) : (
            <Meta
              icon={Wallet}
              className={cn(
                "font-mono tabular-nums",
                row.totalExpectedAmount > 0 && row.paymentReceived >= row.totalExpectedAmount
                  ? "text-emerald-600 dark:text-emerald-400"
                  : row.paymentReceived > 0
                    ? "text-foreground"
                    : "text-muted-foreground"
              )}
            >
              {formatDeliveryNaira(row.paymentReceived)}{" "}
              <span className="font-sans text-muted-foreground">collected</span>
            </Meta>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1.5 md:justify-end">
          <DeliveryRowActions row={row} />
          <Button asChild variant="outline" size="icon" className="size-8 rounded-full">
            <Link href={`/admin/deliveries/${row.id}`} aria-label="Open delivery">
              <ArrowUpRight className="size-4" />
            </Link>
          </Button>
        </div>
      </div>
    </li>
  );
}

type DeliveriesTabCounts = { all: number; stations: number; b2b: number };

function DeliveriesViewTabs({
  view,
  counts,
}: {
  view: DeliveriesListView;
  counts: DeliveriesTabCounts;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pillId = useId();
  const reduce = useReducedMotion();

  const setView = (next: DeliveriesListView) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", next);
    params.delete("page");
    router.push(`?${params.toString()}`);
  };

  const tabs: {
    id: DeliveriesListView;
    label: string;
    count: number;
    icon: React.ReactNode;
  }[] = [
    {
      id: "all",
      label: "All sales",
      count: counts.all,
      icon: <LayoutGrid className="size-4 shrink-0" />,
    },
    {
      id: "stations",
      label: "Managed stations",
      count: counts.stations,
      icon: <Building2 className="size-4 shrink-0" />,
    },
    {
      id: "b2b",
      label: "B2B client",
      count: counts.b2b,
      icon: <List className="size-4 shrink-0" />,
    },
  ];

  return (
    <div
      role="tablist"
      className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-border/60 bg-muted/60 p-1.5 shadow-xs backdrop-blur"
    >
      {tabs.map((tab) => {
        const active = view === tab.id;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => setView(tab.id)}
            className={cn(
              "relative isolate inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-bold tracking-tight transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {active ? (
              <motion.span
                layoutId={`${pillId}-pill`}
                className="absolute inset-0 -z-10 rounded-full bg-primary shadow-md"
                transition={
                  reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }
                }
              />
            ) : null}
            {tab.icon}
            <span>{tab.label}</span>
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[11px] tabular-nums",
                active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-background text-muted-foreground"
              )}
            >
              {tab.count.toLocaleString()}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SalesTable({
  data,
  view = "all",
  tabCounts,
  filterNode,
  filterConfigs,
  serverPagination,
}: {
  data: SaleRow[];
  view?: DeliveriesListView;
  tabCounts?: DeliveriesTabCounts;
  filterNode?: React.ReactNode;
  filterConfigs?: FilterConfig[];
  serverPagination?: Omit<
    NonNullable<DataTableProps<SaleRow, unknown>["serverPagination"]>,
    "onPageChange" | "onPageSizeChange"
  >;
}) {
  const resolvedFilterNode =
    filterNode ??
    (filterConfigs && filterConfigs.length > 0 ? (
      <DataTableFilterDrawer filters={filterConfigs} triggerVariant="default" />
    ) : undefined);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState("");

  const goTo = (mutate: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(searchParams.toString());
    mutate(params);
    router.push(`?${params.toString()}`);
  };

  const searchPlaceholder =
    view === "b2b"
      ? "Filter B2B deliveries…"
      : view === "stations"
        ? "Filter managed station deliveries…"
        : "Search by customer/station…";

  const q = query.trim().toLowerCase();
  const rows = q
    ? data.filter((r) => `${r.customerName} ${r.transportDetails}`.toLowerCase().includes(q))
    : data;
  const heading = view === "b2b" ? "B2B deliveries" : view === "stations" ? "Managed station deliveries" : "Sales deliveries";

  return (
    <div className="space-y-4">
      {tabCounts ? <DeliveriesViewTabs view={view} counts={tabCounts} /> : null}

      <section className="rounded-3xl border border-border/60 bg-muted/20 p-2">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/50 px-4 py-2.5">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            {heading}
            <span className="rounded-full bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {(serverPagination?.totalCount ?? data.length).toLocaleString()}
            </span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label="Search deliveries"
                className="h-9 w-64 max-w-full rounded-full border border-border bg-background pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            </div>
            {resolvedFilterNode}
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            No deliveries found.
          </p>
        ) : (
          <ul className="divide-y divide-border/50 px-2">
            {rows.map((row) => (
              <DeliveryTrackerRow key={row.id} row={row} view={view} />
            ))}
          </ul>
        )}

        {serverPagination ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-3 pb-2 pt-3 text-xs text-muted-foreground">
            <label className="flex items-center gap-2">
              Rows per page
              <select
                value={serverPagination.pageSize}
                onChange={(e) =>
                  goTo((p) => {
                    p.set("take", e.target.value);
                    p.delete("page");
                  })
                }
                className="h-8 rounded-full border border-border bg-background px-2 text-xs"
              >
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <span className="tabular-nums">
                Page {serverPagination.page} of {Math.max(1, serverPagination.totalPages)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={!serverPagination.hasPreviousPage}
                onClick={() => goTo((p) => p.set("page", String(serverPagination.page - 1)))}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={!serverPagination.hasNextPage}
                onClick={() => goTo((p) => p.set("page", String(serverPagination.page + 1)))}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
