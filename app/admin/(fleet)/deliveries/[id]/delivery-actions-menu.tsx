"use client";

import { useState, type ChangeEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileText, Lock, MoreVertical, Pencil, Printer, Tag } from "lucide-react";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { deliveryPdfHref } from "@/lib/fleet/delivery-pdf";
import { EditDeliveryDialog, type StationOption } from "./edit-delivery-dialog";
import { fmtMoneyLocal, sellingPriceError, type DeliveryRecord, type DeliverySummary } from "./delivery-summary";

/** The header's Actions menu and the two edit dialogs it opens. */
export function DeliveryActionsMenu({
  delivery,
  summary: s,
  stations,
}: {
  delivery: DeliveryRecord;
  summary: DeliverySummary;
  stations: StationOption[];
}) {
  const router = useRouter();
  const savedPrice = delivery.amountPerLiter?.toString() || "";
  const [editOpen, setEditOpen] = useState(false);
  const [priceOpen, setPriceOpen] = useState(false);
  const [price, setPrice] = useState(savedPrice);
  const [isSavingPrice, setIsSavingPrice] = useState(false);
  const [priceError, setPriceError] = useState<string | null>(null);

  const handleSavePrice = async () => {
    const problem = sellingPriceError(price, s.isTransportFinalized);
    if (problem) {
      setPriceError(problem);
      return;
    }
    setIsSavingPrice(true);
    setPriceError(null);
    const res = await apiPatch(`/api/tenant/fleet/deliveries/${delivery.id}`, {
      amountPerLiter: Number(price),
      sellingPriceOnly: true,
    });
    setIsSavingPrice(false);
    if (res.error) {
      setPriceError(res.error.message);
    } else {
      setPriceOpen(false);
      toast.success("Selling price updated.");
      router.refresh();
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-9 gap-1.5 font-medium" title="Actions">
            <span className="hidden sm:inline">Actions</span>
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {!s.isTransportFinalized ? (
            <>
              <DropdownMenuItem
                onClick={() => {
                  setPrice(savedPrice);
                  setPriceError(null);
                  setPriceOpen(true);
                }}
              >
                <Tag className="w-4 h-4 mr-2 text-muted-foreground" />
                <span>Edit selling price</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setEditOpen(true)}>
                <Pencil className="w-4 h-4 mr-2 text-muted-foreground" />
                <span>Edit Delivery</span>
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem disabled className="opacity-50 cursor-not-allowed">
              <Lock className="w-4 h-4 mr-2 text-muted-foreground" />
              <span>Edits locked — reopen transport</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href={`/admin/fleet/deliveries/${delivery.id}/waybill`}>
              <Printer className="w-4 h-4 mr-2 text-muted-foreground" />
              <span>Print Waybill</span>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={deliveryPdfHref(delivery.id)} target="_blank" rel="noopener">
              <FileText className="w-4 h-4 mr-2 text-muted-foreground" />
              <span>Invoice PDF</span>
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        open={priceOpen && !s.isTransportFinalized}
        onOpenChange={(open: boolean) => {
          if (!isSavingPrice && !s.isTransportFinalized) {
            setPriceOpen(open);
            if (!open) setPriceError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Tag className="size-5 text-primary" />
              Edit selling price
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Order purchase price (reference)</p>
              <p className="font-mono font-semibold text-foreground">
                {s.orderPurchasePricePerLitre > 0 ? `${fmtMoneyLocal(s.orderPurchasePricePerLitre)}/${s.volumeUnit}` : "—"}
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Selling price should not match purchase cost unless that is intentional.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sellingPriceAmount">Selling price per {s.volumeUnit === "KG" ? "KG" : "litre"} (₦)</Label>
              <FormattedNumberInput
                id="sellingPriceAmount"
                min="0"
                value={price}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setPrice(e.target.value)}
                prefixText="₦"
              />
            </div>
            {priceError ? <p className="text-sm text-destructive">{priceError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPriceOpen(false)} disabled={isSavingPrice}>Cancel</Button>
            <Button onClick={handleSavePrice} disabled={isSavingPrice}>
              {isSavingPrice ? <SpinnerEllipsis /> : "Save selling price"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <EditDeliveryDialog open={editOpen} onOpenChange={setEditOpen} delivery={delivery} summary={s} stations={stations} />
    </>
  );
}
