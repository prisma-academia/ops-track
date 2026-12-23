"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ChevronsUpDown, Link2, RotateCcw, Trash2 } from "lucide-react";
import { apiDelete, apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { getLossTypeLabel } from "@/lib/fleet/loss-types";
import type { TripLossLog } from "./transport-summary";

export function ReopenTransportButton({ transportId }: { transportId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isReopening, setIsReopening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleReopen = async () => {
    setIsReopening(true);
    setError(null);
    try {
      const res = await apiPatch(`/api/tenant/fleet/transports/${transportId}`, { status: "IN_TRANSIT" });
      if (res.error) {
        setError(res.error.message);
        toast.error(res.error.message || "Failed to reopen transport.");
      } else {
        setOpen(false);
        toast.success("Transport reopened. You can edit selling prices on linked sales, then finalize again.");
        router.refresh();
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "An unexpected error occurred.";
      setError(message);
      toast.error(message);
    } finally {
      setIsReopening(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <RotateCcw className="h-4 w-4 mr-2" />
        Reopen transport
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reopen transport?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">
                This sets the trip back to <span className="font-medium text-foreground">In transit</span> so you can
                correct selling prices on linked sales. Payments, volumes, and waybills are not removed.
              </span>
              <span className="block">After fixing prices on each sale, finalize this transport again when you are done.</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? <p className="text-sm text-destructive px-1">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isReopening}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isReopening}
              onClick={(e) => {
                e.preventDefault();
                void handleReopen();
              }}
            >
              {isReopening ? <SpinnerEllipsis /> : "Reopen transport"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export type LinkableOrder = { id: string; reference?: string | null; sourceDepot?: string | null };

const orderLabel = (o: LinkableOrder) => `${o.sourceDepot || "Depot"} - ${o.reference || "Unnamed"}`;

export function LinkOrderButton({ transportId, orders, currentOrderId }: { transportId: string; orders: LinkableOrder[]; currentOrderId?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectOpen, setSelectOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState(currentOrderId || "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = orders.find((o) => o.id === selectedOrderId);

  const handleLink = async () => {
    setIsSubmitting(true);
    setError(null);
    const res = await apiPatch(`/api/tenant/fleet/transports/${transportId}`, { orderId: selectedOrderId || null });
    setIsSubmitting(false);
    if (res.error) {
      setError(res.error.message);
    } else {
      setOpen(false);
      router.refresh();
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" className="h-7 px-2" onClick={() => setOpen(true)}>
        <Link2 className="h-3 w-3 mr-1" />
        Link
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Link to Order</DialogTitle>
            <DialogDescription>Associate this transport with a procurement order for volume tracking.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Procurement Order</Label>
              <Popover open={selectOpen} onOpenChange={setSelectOpen}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="outline" className="w-full justify-between font-normal">
                    <span className="truncate">{selected ? orderLabel(selected) : "Select order..."}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search order..." />
                    <CommandList>
                      <CommandEmpty>No order found.</CommandEmpty>
                      <CommandGroup>
                        {orders.map((o) => (
                          <CommandItem
                            key={o.id}
                            value={`${o.reference || o.id} ${o.sourceDepot || ""}`}
                            onSelect={() => {
                              setSelectedOrderId(o.id);
                              setSelectOpen(false);
                            }}
                          >
                            {orderLabel(o)}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={handleLink} disabled={isSubmitting || !selectedOrderId}>
              {isSubmitting ? <SpinnerEllipsis /> : "Link Order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The bin icon on a loss-log row, with its confirmation. */
export function DeleteLossLogButton({ transportId, log }: { transportId: string; log: TripLossLog }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const lost = Number(log.lostQuantity || 0);
  const expenses = Number(log.expensesIncurred || 0);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      const res = await apiDelete(`/api/tenant/fleet/transports/${transportId}/losses/${log.id}`);
      if (res.error) {
        toast.error(res.error.message || "Failed to delete loss incident log.");
      } else {
        toast.success("Loss incident log deleted. Tank volume and deductions updated.");
        setOpen(false);
        router.refresh();
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "An unexpected error occurred.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
        onClick={() => setOpen(true)}
        title="Delete loss log"
        aria-label="Delete loss log"
      >
        <Trash2 className="h-4 w-4" />
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" />
              Delete Loss Incident Log
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-foreground/80">
                <p>
                  Are you sure you want to delete this <strong>{getLossTypeLabel(log.lossType)}</strong> incident log?
                </p>
                <div className="p-3 rounded-lg border bg-muted/40 text-xs space-y-1.5 my-2">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Volume Lost:</span>
                    <span className="font-semibold text-destructive">{lost.toLocaleString()} L</span>
                  </div>
                  {expenses > 0 && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Expenses Incurred:</span>
                      <span className="font-semibold font-mono text-destructive">₦{expenses.toLocaleString()}</span>
                    </div>
                  )}
                  {log.comment && (
                    <div className="pt-1.5 text-muted-foreground border-t border-border/50 italic">&quot;{log.comment}&quot;</div>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Deleting this log will restore <strong>{lost.toLocaleString()} L</strong> back to the truck&apos;s available capacity and reverse associated financial deductions.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleDelete();
              }}
              disabled={isDeleting}
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
            >
              {isDeleting ? <SpinnerEllipsis /> : "Delete Incident"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
