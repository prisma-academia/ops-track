"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  DropletIcon,
  FuelStationIcon,
  Loading03Icon,
  LockIcon,
  Money03Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { apiGet, apiPost } from "@/lib/client/api";
import { cn, formatNumberInput } from "@/lib/utils";
import type { DippingCorrectContext } from "./dippings-manager";

type PriceRow = {
  productType: string;
  pricePerLiter: number | string;
  effectiveFrom: string;
};

const MAX_PRICE_OPTIONS = 10;
const REASON_SUGGESTIONS = [
  "Wrong price applied",
  "Typing error on closing",
  "Late station price update",
];

function fmtMoney(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-NG", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseDecimalInput(value: string): number | null {
  if (!value.trim()) return null;
  const n = Number(value.replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/** Naira totals from L × price — avoid float dust in the UI. */
function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function tankLevelTone(pct: number, depleted: boolean, hasValues: boolean) {
  if (!hasValues) {
    return { Icon: FuelStationIcon, iconClass: "text-muted-foreground", bar: "bg-muted-foreground", hint: "" };
  }
  if (depleted || pct <= 20) {
    return {
      Icon: Alert02Icon,
      iconClass: "text-red-600 dark:text-red-400",
      bar: "bg-red-500",
      hint: depleted ? "Empty" : "Low volume",
    };
  }
  if (pct <= 50) {
    return {
      Icon: Alert02Icon,
      iconClass: "text-amber-600 dark:text-amber-400",
      bar: "bg-amber-500",
      hint: "Low volume",
    };
  }
  return {
    Icon: CheckmarkCircle02Icon,
    iconClass: "text-emerald-600 dark:text-emerald-400",
    bar: "bg-emerald-500",
    hint: "Normal",
  };
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h3>
  );
}

function FieldHint({ icon, children, tone }: { icon?: IconSvgElement; children: React.ReactNode; tone?: "error" }) {
  return (
    <p
      className={cn(
        "mt-1.5 flex items-center gap-1 text-xs",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {icon ? <HugeiconsIcon icon={icon} className="size-3.5 shrink-0" /> : null}
      {children}
    </p>
  );
}

export function DippingCorrectDialog({
  context,
  open,
  onOpenChange,
}: {
  context: DippingCorrectContext | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const closingRef = React.useRef<HTMLInputElement>(null);
  const [closing, setClosing] = React.useState("");
  const [priceKey, setPriceKey] = React.useState<string>("");
  const [prices, setPrices] = React.useState<PriceRow[]>([]);
  const [pricesLoading, setPricesLoading] = React.useState(false);
  const [pricesError, setPricesError] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const [touched, setTouched] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  const loadPrices = React.useCallback(async () => {
    if (!context) return;
    setPricesLoading(true);
    setPricesError(null);
    try {
      const res = await apiGet<PriceRow[]>(`/api/tenant/stations/${context.stationId}/prices`);
      if (res.error || !res.data) {
        setPricesError(res.error?.message ?? "Could not load station prices.");
        return;
      }
      const list = res.data
        .filter((row) => row.productType === context.productType)
        .sort((a, b) => +new Date(b.effectiveFrom) - +new Date(a.effectiveFrom))
        .slice(0, MAX_PRICE_OPTIONS);
      setPrices(list);
      setPriceKey(list[0]?.effectiveFrom ?? "");
    } catch {
      setPricesError("Could not load station prices.");
    } finally {
      setPricesLoading(false);
    }
  }, [context]);

  React.useEffect(() => {
    if (!context || !open) return;
    // Reset the form each time the dialog opens for a record.
    /* eslint-disable react-hooks/set-state-in-effect */
    setClosing(String(context.closingLiters));
    setReason("");
    setTouched(false);
    setPrices([]);
    setPriceKey("");
    void loadPrices();
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [context, open, loadPrices]);

  // Opening is locked: it is the period's fixed starting volume.
  const openL = context ? context.openingLiters : null;
  const closeL = parseDecimalInput(closing);
  const selectedPrice = prices.find((p) => p.effectiveFrom === priceKey);
  const priceL = selectedPrice ? Number(selectedPrice.pricePerLiter) : null;

  const remainingPct =
    openL != null && openL > 0 && closeL != null
      ? Math.max(0, Math.min(100, (closeL / openL) * 100))
      : 0;
  const depleted = closeL != null && openL != null && openL > 0 && closeL <= 0.009;
  const hasLevelValues = openL != null && closeL != null;
  const tone = tankLevelTone(remainingPct, depleted, hasLevelValues);

  const soldLiters = openL != null && closeL != null ? Math.max(0, openL - closeL) : null;
  const salesAmount =
    soldLiters != null && priceL != null && priceL > 0 ? roundMoney(soldLiters * priceL) : null;

  const closingError =
    closing.trim() === ""
      ? "Enter the closing volume."
      : closeL == null
        ? "Enter a valid volume."
        : openL != null && closeL > openL + 0.001
          ? `Cannot exceed opening (${openL.toLocaleString()} L).`
          : null;
  const reasonError = reason.trim().length < 3 ? "Add a short reason (at least 3 characters)." : null;
  const priceError = !pricesLoading && priceL == null ? "Select the price that applied." : null;
  const canSubmit = !closingError && !reasonError && !priceError && !submitting;

  const handleSubmit = async () => {
    setTouched(true);
    if (!context || openL == null || closeL == null || priceL == null) return;
    if (closingError || reasonError || priceError) return;
    if (context.expectedMinOpening != null && openL + 0.001 < context.expectedMinOpening) {
      toast.error(`Opening cannot be less than the last closing (${context.expectedMinOpening.toLocaleString()} L).`);
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiPost(
        `/api/tenant/stations/${context.stationId}/dipping-sessions/${context.sessionId}/closings/${context.closingId}/correct`,
        {
          openingLiters: openL,
          closingLiters: closeL,
          pricePerLiter: priceL,
          reason: reason.trim(),
        },
      );
      if (res.error) {
        toast.error(res.error.message);
        return;
      }
      toast.success("Dipping updated. Refreshing…");
      onOpenChange(false);
      router.refresh();
    } catch {
      toast.error("Could not save this correction.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!context) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-0 p-0 sm:max-w-2xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          closingRef.current?.focus();
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSubmit();
          }
        }}
      >
        <DialogHeader className="border-b px-6 py-4 text-left">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <HugeiconsIcon icon={Settings02Icon} className="size-5" />
            </div>
            <div className="min-w-0 space-y-2">
              <div>
                <DialogTitle>Correct dipping</DialogTitle>
                <DialogDescription>
                  Fix the closing volume or the applied price for this record.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline">{context.stationName}</Badge>
                <Badge variant="outline">{context.tankName}</Badge>
                <Badge variant="secondary">{context.productType}</Badge>
                <Badge variant="secondary">{formatReason(context.reason)}</Badge>
                <Badge variant={context.salesLogId ? "default" : "outline"}>
                  {context.salesLogId ? "Linked sale (not approved)" : "No sales report yet"}
                </Badge>
              </div>
            </div>
          </div>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-6 overflow-y-auto px-6 py-5">
          <section className="space-y-3">
            <SectionHeading>Volumes</SectionHeading>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="dip-correct-opening" className="flex items-center gap-1">
                  Opening (L)
                  <HugeiconsIcon icon={LockIcon} className="size-3 text-muted-foreground" />
                </Label>
                <FormattedNumberInput
                  id="dip-correct-opening"
                  className="mt-1.5 bg-muted/50"
                  value={String(openL ?? "")}
                  readOnly
                  tabIndex={-1}
                  prefixIcon={<HugeiconsIcon icon={DropletIcon} className="size-4 text-muted-foreground" />}
                />
                <FieldHint>Fixed for this period</FieldHint>
              </div>
              <div>
                <Label htmlFor="dip-correct-closing">Closing (L)</Label>
                <FormattedNumberInput
                  id="dip-correct-closing"
                  ref={closingRef}
                  inputMode="decimal"
                  className="mt-1.5"
                  value={closing}
                  aria-invalid={touched && !!closingError}
                  onChange={(e) => setClosing(e.target.value)}
                  prefixIcon={<HugeiconsIcon icon={DropletIcon} className="size-4 text-muted-foreground" />}
                />
                {closingError && (touched || closing.trim() !== "") ? (
                  <FieldHint tone="error">{closingError}</FieldHint>
                ) : (
                  <FieldHint>Litres left in the tank</FieldHint>
                )}
              </div>
              <div>
                <Label htmlFor="dip-correct-remaining" className="flex items-center gap-1">
                  Tank remaining (L)
                  <HugeiconsIcon icon={LockIcon} className="size-3 text-muted-foreground" />
                </Label>
                <FormattedNumberInput
                  id="dip-correct-remaining"
                  className="mt-1.5 bg-muted/50"
                  value={closeL != null ? String(closeL) : ""}
                  readOnly
                  tabIndex={-1}
                  prefixIcon={<HugeiconsIcon icon={FuelStationIcon} className="size-4 text-muted-foreground" />}
                  suffixIcon={<HugeiconsIcon icon={tone.Icon} className={cn("size-4", tone.iconClass)} />}
                />
                <FieldHint>Follows closing</FieldHint>
              </div>
            </div>
            {hasLevelValues ? (
              <div className="space-y-1">
                <Progress value={remainingPct} indicatorClassName={tone.bar} />
                <p className="text-xs text-muted-foreground">
                  {tone.hint ? `${tone.hint} · ` : ""}
                  {remainingPct.toFixed(0)}% of opening
                </p>
              </div>
            ) : null}
          </section>

          <section className="space-y-3">
            <SectionHeading>Price applied</SectionHeading>
            <div>
              <Label htmlFor="dip-correct-price">Price per litre</Label>
              {pricesLoading ? (
                <Skeleton className="mt-1.5 h-10 w-full" />
              ) : pricesError ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  <span>{pricesError}</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => void loadPrices()}>
                    Retry
                  </Button>
                </div>
              ) : prices.length === 0 ? (
                <FieldHint tone="error">No price history found for {context.productType}.</FieldHint>
              ) : (
                <Select value={priceKey} onValueChange={setPriceKey}>
                  <SelectTrigger id="dip-correct-price" className="mt-1.5 h-10 w-full font-mono tabular-nums">
                    <SelectValue placeholder="Select a recent price" />
                  </SelectTrigger>
                  <SelectContent>
                    {prices.map((p, i) => (
                      <SelectItem key={p.effectiveFrom} value={p.effectiveFrom}>
                        <span className="font-mono tabular-nums">{fmtMoney(Number(p.pricePerLiter))}</span>
                        <span className="text-muted-foreground"> · updated {fmtDateTime(p.effectiveFrom)}</span>
                        {i === 0 ? <span className="ml-1 text-emerald-600"> (current)</span> : null}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {!pricesLoading && !pricesError && prices.length > 0 ? (
                <FieldHint>Showing the {prices.length} most recent price updates.</FieldHint>
              ) : null}
            </div>
          </section>

          <section className="rounded-lg border bg-muted/30 p-4">
            <div className="grid grid-cols-3 gap-4">
              <div>
                <p className="text-xs text-muted-foreground">Litres sold</p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                  {soldLiters != null ? formatNumberInput(soldLiters.toFixed(2)) : "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Price / L</p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                  {priceL != null ? fmtMoney(priceL) : "—"}
                </p>
              </div>
              <div>
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <HugeiconsIcon icon={Money03Icon} className="size-3.5" />
                  Sales amount
                </p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-primary">
                  {salesAmount != null ? fmtMoney(salesAmount) : "—"}
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <SectionHeading>Reason</SectionHeading>
            <div>
              <Textarea
                id="dip-correct-reason"
                rows={3}
                maxLength={300}
                value={reason}
                aria-invalid={touched && !!reasonError}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why is this correction needed?"
              />
              <div className="mt-1.5 flex items-start justify-between gap-2">
                {touched && reasonError ? (
                  <FieldHint tone="error">{reasonError}</FieldHint>
                ) : (
                  <span />
                )}
                <span className="text-xs tabular-nums text-muted-foreground">{reason.length}/300</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {REASON_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setReason(s)}
                    className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {context.salesLogId
                ? "Linked sales report litres and price will be updated. Payments stay as recorded; a mismatch may flag the sale for review."
                : "Only dipping volumes and applied price are updated. No sales report is linked yet."}
            </p>
          </section>
        </div>

        <div className="flex items-center justify-between gap-2 border-t bg-background px-6 py-4">
          <span className="hidden text-xs text-muted-foreground sm:inline">Ctrl/⌘ + Enter to save</span>
          <div className="ml-auto flex gap-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="button" disabled={!canSubmit} onClick={handleSubmit}>
              {submitting ? (
                <>
                  <HugeiconsIcon icon={Loading03Icon} className="size-4 animate-spin" />
                  Saving…
                </>
              ) : (
                "Save correction"
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function formatReason(reason: string | null) {
  const labels: Record<string, string> = {
    END_OF_DAY: "End of Day",
    PRICE_CHANGE: "Price Change",
    ROUTINE: "Routine",
  };
  if (!reason) return "Closing";
  return labels[reason] ?? reason.replaceAll("_", " ");
}
