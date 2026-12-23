"use client";

import { format } from "date-fns";
import { ExternalLink, FileText, Image as ImageIcon, Loader2, Trash2, Upload, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { cn } from "@/lib/utils";
import { fmtMoney, isLegacyLine, isPdfUrl, sourceLabel, userName } from "./sales-report-model";
import type { PaymentReviewState, ReviewDecision } from "./use-payment-review";

function ReceiptPane({ review }: { review: PaymentReviewState }) {
  const { line, isUploading, isUploadingThis, isDeletingReceipt } = review;
  const receiptUrl = line?.receiptUrl ?? null;
  const busy = isUploading || isDeletingReceipt;

  return (
    <div className="flex flex-col h-full rounded-xl border border-border/80 bg-muted/10 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2 border-b bg-muted/20">
        <span className="text-xs font-semibold text-foreground">Receipt Document</span>
        {receiptUrl && (
          <span className="text-xs text-muted-foreground">{isPdfUrl(receiptUrl) ? "PDF Document" : "Image Receipt"}</span>
        )}
      </div>

      <div className="relative flex-1 flex flex-col items-center justify-center p-3 min-h-[280px] sm:min-h-[320px] bg-background/50 overflow-hidden">
        {receiptUrl ? (
          isPdfUrl(receiptUrl) ? (
            <div className="flex flex-col items-center justify-center p-4 text-center">
              <div className="mb-2 flex size-12 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600">
                <FileText className="size-6" />
              </div>
              <p className="text-xs font-medium text-foreground">PDF Receipt Attached</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Click &quot;View in another tab&quot; below to open the PDF.
              </p>
            </div>
          ) : (
            <div className="relative flex size-full items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={receiptUrl} alt="Receipt preview" className="max-h-[300px] w-full rounded-md object-contain" />
            </div>
          )
        ) : (
          <div className="flex flex-col items-center justify-center p-4 text-center">
            <div className="mb-2 flex size-12 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <ImageIcon className="size-6" />
            </div>
            <p className="text-xs font-medium text-foreground">No Receipt Attached</p>
            <p className="mt-0.5 max-w-[220px] text-xs text-muted-foreground">
              No document has been uploaded for this payment yet.
            </p>
          </div>
        )}

        {(isUploadingThis || isDeletingReceipt) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/80 backdrop-blur-xs">
            <Loader2 className="size-6 animate-spin text-primary" />
            <span className="mt-1.5 text-xs font-medium text-muted-foreground">
              {isDeletingReceipt ? "Deleting receipt..." : "Uploading receipt..."}
            </span>
          </div>
        )}
      </div>

      <div className="border-t bg-card/95 px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-1">
          <label className={cn("inline-flex", busy && "pointer-events-none opacity-50")}>
            <input
              type="file"
              accept="image/png,image/jpeg,image/jpg,image/webp,application/pdf"
              className="hidden"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file || !line) return;
                await review.uploadReceipt(file);
              }}
            />
            <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" type="button" disabled={busy} asChild>
              <span>
                <Upload className="size-3.5" />
                {receiptUrl ? "Reupload" : "Upload"}
              </span>
            </Button>
          </label>

          {receiptUrl && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              type="button"
              disabled={busy}
              onClick={() => window.open(receiptUrl, "_blank", "noopener,noreferrer")}
            >
              <ExternalLink className="size-3.5" />
              View in another tab
            </Button>
          )}
        </div>

        {receiptUrl && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50"
            type="button"
            disabled={busy}
            onClick={() => review.deleteReceipt()}
          >
            <Trash2 className="size-3.5" />
            Delete
          </Button>
        )}
      </div>
    </div>
  );
}

function PaymentSummary({ review }: { review: PaymentReviewState }) {
  const { line } = review;
  return (
    <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Payment Summary</span>
        <span className="text-base font-bold tracking-tight text-foreground">{line ? fmtMoney(line.amount) : "₦0.00"}</span>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 border-t text-xs">
        <div>
          <span className="text-muted-foreground">Method: </span>
          <span className="font-medium text-foreground">{line?.method ?? "—"}</span>
        </div>
        <div>
          <span className="text-muted-foreground">Source: </span>
          <span className="font-medium text-foreground">{sourceLabel(line?.sourceType)}</span>
        </div>
        <div className="truncate" title={line?.bankName}>
          <span className="text-muted-foreground">Bank: </span>
          <span className="font-medium text-foreground">{line?.bankName ?? "—"}</span>
        </div>
        <div>
          <span className="text-muted-foreground">Account: </span>
          <span className="font-mono text-foreground">{line?.accountNumber ?? "—"}</span>
        </div>
        {line?.accountName && line.accountName !== "—" && (
          <div className="col-span-2 truncate" title={line.accountName}>
            <span className="text-muted-foreground">Account Name: </span>
            <span className="font-medium text-foreground">{line.accountName}</span>
          </div>
        )}
        <div>
          <span className="text-muted-foreground">Date: </span>
          <span className="font-medium text-foreground">{line ? format(new Date(line.logDate), "LLL dd, y") : "—"}</span>
        </div>
        <div className="truncate" title={userName(line?.recordedBy)}>
          <span className="text-muted-foreground">By: </span>
          <span className="font-medium text-foreground">{userName(line?.recordedBy)}</span>
        </div>
      </div>
    </div>
  );
}

function ReviewForm({ review }: { review: PaymentReviewState }) {
  const { decision, reason, apiError, isSubmitting, isUploading, isDeletingReceipt } = review;
  const remarksLength = reason.trim().length;
  return (
    <form onSubmit={review.submit} className="flex flex-col space-y-3 pt-0.5">
      <div className="space-y-1.5">
        <Label className="text-sm font-semibold">Review Decision</Label>
        <Select value={decision} onValueChange={(val) => review.setDecision(val as ReviewDecision)}>
          <SelectTrigger className="h-9 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="APPROVED">Approve this payment</SelectItem>
            <SelectItem value="REJECTED">Reject this payment</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="review-reason" className="text-sm font-semibold">
            Remarks <span className="text-rose-600">*</span>
          </Label>
          <span className={cn("text-xs", remarksLength < 5 ? "text-muted-foreground" : "text-emerald-600 font-medium")}>
            {remarksLength}/5 chars min
          </span>
        </div>
        <Textarea
          id="review-reason"
          placeholder="Enter remarks (minimum 5 characters)..."
          value={reason}
          onChange={(e) => review.changeReason(e.target.value)}
          className="min-h-[85px] resize-none text-sm"
        />
      </div>

      {apiError && <p className="text-xs font-medium text-rose-600">{apiError}</p>}

      <Button
        type="submit"
        disabled={isSubmitting || isUploading || isDeletingReceipt}
        className={cn("h-10 w-full gap-2 font-medium", decision === "REJECTED" && "bg-rose-600 text-white hover:bg-rose-700")}
      >
        {isSubmitting ? (
          <>
            <SpinnerEllipsis />
            <span>Saving...</span>
          </>
        ) : decision === "APPROVED" ? (
          "Save & Approve"
        ) : (
          "Save & Reject"
        )}
      </Button>
    </form>
  );
}

export function PaymentReviewDialog({ review }: { review: PaymentReviewState }) {
  const { line } = review;
  return (
    <Dialog open={review.open} onOpenChange={review.setOpen}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] overflow-y-auto sm:max-w-4xl lg:max-w-5xl">
        <DialogHeader className="gap-0">
          <div className="flex items-center justify-between pb-2 border-b">
            <DialogTitle className="text-base font-semibold">Payment Review & Receipt</DialogTitle>
            <DialogClose asChild>
              <Button
                variant="outline"
                size="icon"
                className="size-8 rounded-full border text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="size-4" />
                <span className="sr-only">Close</span>
              </Button>
            </DialogClose>
          </div>
        </DialogHeader>

        <div className="mt-3 grid grid-cols-1 gap-6 md:grid-cols-2">
          <ReceiptPane review={review} />
          <div className="flex flex-col space-y-4">
            <PaymentSummary review={review} />
            {line && isLegacyLine(line) ? (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                This payment was recorded before individual payment reviews were enabled and cannot be reviewed separately.
              </div>
            ) : (
              <ReviewForm review={review} />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
