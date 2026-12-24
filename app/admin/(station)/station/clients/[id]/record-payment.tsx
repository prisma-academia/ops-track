"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const METHODS = [
  { value: "TRANSFER", label: "Bank transfer" },
  { value: "CASH", label: "Cash" },
  { value: "POS", label: "POS" },
  { value: "CHEQUE", label: "Cheque" },
] as const;

/**
 * D-06: staff record money a client paid the station (the portal takes no
 * online payments). FIN-002: from an invoice's page it pays that invoice
 * first (`invoice`), then the oldest others; the receipt opens afterwards.
 */
export function RecordPayment({ clientId, billingModel, invoice, whtSuggestion }: { clientId: string; billingModel: string; invoice?: { id: string; number: string; balance: number }; /** FIN-011: WHT the client is expected to withhold on this invoice (from the workspace's WHT rule). */ whtSuggestion?: { ratePercent: number; amount: number } | null }) {
  const router = useRouter();
  const prepaid = billingModel === "PREPAID" && !invoice;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(invoice ? String(invoice.balance) : "");
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("TRANSFER");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [wht, setWht] = useState("");
  const [busy, setBusy] = useState(false);
  // FIN-002: e-mail the receipt (skipped by the server when the client has no address).
  const [emailReceipt, setEmailReceipt] = useState(true);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const naira = Number(amount.replace(/,/g, ""));
    if (!Number.isFinite(naira) || naira <= 0) return toast.error("Enter the amount the client paid.");
    const withheld = wht.trim() ? Number(wht.replace(/,/g, "")) : 0;
    if (!Number.isFinite(withheld) || withheld < 0) return toast.error("Enter the WHT withheld as an amount, or leave it empty.");
    setBusy(true);
    const res = await apiPost<{ payment: { reference: string }; receiptSentTo: string | null }>(`/api/tenant/clients/${clientId}/payments`, {
      amount: naira,
      purpose: invoice ? "INVOICE_PAYMENT" : prepaid ? "DEPOSIT" : "DEBT_SETTLEMENT",
      invoiceId: invoice?.id,
      method,
      reference: reference.trim() || undefined,
      note: note.trim() || undefined,
      whtWithheld: !prepaid && withheld > 0 ? withheld : undefined,
      emailReceipt,
    });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    const ref = res.data?.payment.reference;
    const sentTo = res.data?.receiptSentTo;
    toast.success(sentTo ? `Payment recorded. Receipt e-mailed to ${sentTo}.` : "Payment recorded.", ref ? { action: { label: "Receipt", onClick: () => router.push(`/admin/finance/invoices/receipts/${encodeURIComponent(ref)}`) } } : undefined);
    setOpen(false);
    setAmount(""); setReference(""); setNote(""); setWht("");
    router.refresh();
  }

  return (
    <>
      {invoice ? (
        <Button size="sm" onClick={() => setOpen(true)}>Record payment</Button>
      ) : (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setOpen(true)}>Record payment</Button>
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Record a payment</DialogTitle>
            <DialogDescription>
              {invoice
                ? `Pays invoice ${invoice.number} first; anything more goes to older open invoices, then the client's wallet credit.`
                : prepaid ? "Adds to the client's deposit." : "Pays off the oldest open invoices first, then the balance."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount">Amount (₦)</Label>
              <Input id="pay-amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="50,000" />
            </div>
            {!prepaid ? (
              <div className="space-y-1.5">
                <Label htmlFor="pay-wht">WHT withheld by the client (₦, optional)</Label>
                <Input id="pay-wht" inputMode="decimal" value={wht} onChange={(e) => setWht(e.target.value)} placeholder="0" />
                <p className="text-xs text-muted-foreground">
                  Enter the cash received as the amount. WHT the client kept back (with a credit note) is added to it to settle what they owe.
                  {whtSuggestion && invoice ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="underline underline-offset-2"
                        onClick={() => {
                          setWht(String(whtSuggestion.amount));
                          setAmount(String(Math.max(0, Math.round((invoice.balance - whtSuggestion.amount) * 100) / 100)));
                        }}
                      >
                        Use {whtSuggestion.ratePercent}% WHT ({whtSuggestion.amount.toLocaleString("en-NG", { style: "currency", currency: "NGN" })})
                      </button>
                    </>
                  ) : null}
                </p>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="pay-method">How it was paid</Label>
              <select
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as typeof method)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-ref">Reference (optional)</Label>
              <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transfer or receipt number" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-note">Note (optional)</Label>
              <Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={emailReceipt} onChange={(e) => setEmailReceipt(e.target.checked)} className="size-4" />
              E-mail the receipt to the client
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Recording…" : "Record payment"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
