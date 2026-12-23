"use client";

import { format } from "date-fns";
import { Image as ImageIcon, User } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn, formatTimeOnly } from "@/lib/utils";
import { fmtMoney, receiptName, userName, type PaymentLine, type SalesReportUser } from "./sales-report-model";

function ReviewEvent({
  label,
  approved,
  by,
  at,
  reason,
}: {
  label: string;
  approved: boolean;
  by: SalesReportUser | null | undefined;
  at?: string | Date;
  reason?: string | null;
}) {
  return (
    <div className="relative">
      <div
        className={cn(
          "absolute top-1 -left-5 size-3 rounded-full border-2 border-background",
          approved ? "bg-emerald-600" : "bg-rose-600",
        )}
      />
      <div
        className={cn(
          "rounded-xl border bg-card p-4 shadow-sm",
          approved ? "border-emerald-500/20 bg-emerald-500/5" : "border-rose-500/20 bg-rose-500/5",
        )}
      >
        <span className={cn("mb-1 block text-sm font-semibold", approved ? "text-emerald-600" : "text-rose-600")}>
          {label} {approved ? "approved" : "rejected"}
        </span>
        <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
          <User className="size-3.5" />
          <span>
            By <strong className="text-foreground">{userName(by)}</strong>
            {by?.email ? ` (${by.email})` : ""}
          </span>
        </div>
        {at && <p className="text-xs text-muted-foreground">{format(new Date(at), "LLL dd, y p")}</p>}
        {reason && (
          <div
            className={cn(
              "whitespace-pre-wrap rounded-lg border bg-background/60 p-3 text-sm italic text-muted-foreground",
              at && "mt-2",
            )}
          >
            {reason}
          </div>
        )}
      </div>
    </div>
  );
}

export function PaymentDetailsSheet({
  row,
  onClose,
  onOpenReceipt,
}: {
  row: PaymentLine | null;
  onClose: () => void;
  onOpenReceipt: (url: string, name: string) => void;
}) {
  const submittedTime = row?.createdAt ? formatTimeOnly(row.createdAt) : null;
  return (
    <Sheet open={!!row} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-[400px] flex-col sm:w-[540px]">
        <SheetHeader>
          <SheetTitle>Entry details</SheetTitle>
          <SheetDescription>Timeline and logging details for this remittance.</SheetDescription>
        </SheetHeader>
        {row && (
          <div className="flex-1 space-y-6 overflow-y-auto px-4 py-6">
            <div className="grid grid-cols-2 gap-3 rounded-xl border p-4 text-sm">
              <div>
                <span className="block text-xs text-muted-foreground">Method</span>
                <span>{row.label}</span>
              </div>
              <div>
                <span className="block text-xs text-muted-foreground">Amount sent</span>
                <span className="font-mono font-semibold">{fmtMoney(row.amount)}</span>
              </div>
              <div>
                <span className="block text-xs text-muted-foreground">Bank</span>
                <span>{row.bankName}</span>
              </div>
              <div>
                <span className="block text-xs text-muted-foreground">Account</span>
                <span className="font-mono">{row.accountNumber}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{row.accountName}</span>
              </div>
              {row.receiptUrl && (
                <div className="col-span-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 w-full gap-1.5"
                    onClick={() => onOpenReceipt(row.receiptUrl!, receiptName(row.method))}
                  >
                    <ImageIcon className="size-3.5" />
                    View Receipt Document
                  </Button>
                </div>
              )}
            </div>

            <div className="relative space-y-6 pl-6 before:absolute before:top-2 before:bottom-2 before:left-[11px] before:w-0.5 before:bg-border/60">
              <div className="relative">
                <div className="absolute top-1 -left-5 size-3 rounded-full border-2 border-background bg-primary" />
                <div className="rounded-xl border bg-card p-4 shadow-sm">
                  <span className="mb-1 block text-sm font-semibold">Sales log submitted</span>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <User className="size-3.5" />
                    <span>
                      By <strong className="text-foreground">{userName(row.recordedBy)}</strong>
                      {row.recordedBy?.email ? ` (${row.recordedBy.email})` : ""}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {format(new Date(row.logDate), "LLL dd, y")}
                    {submittedTime ? ` at ${submittedTime}` : ""}
                  </p>
                </div>
              </div>

              {row.reviews.map((event) => (
                <ReviewEvent
                  key={event.id}
                  label={row.label}
                  approved={event.status === "APPROVED"}
                  by={event.reviewedBy}
                  at={event.reviewedAt}
                  reason={event.reason}
                />
              ))}
              {row.reviews.length === 0 && row.status !== "PENDING" && (
                <ReviewEvent
                  label={row.label}
                  approved={row.status === "APPROVED"}
                  by={row.approvedBy}
                  reason={row.reason}
                />
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
