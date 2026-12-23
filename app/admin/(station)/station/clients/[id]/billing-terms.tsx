"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type BillingTermsValue = { creditLimit: number; billingCycleDays: number; paymentTermsDays: number; holdAfterDays: number };

/** FIN-001/003 (D-63, D-64): a postpaid client's credit limit, billing cycle, payment terms and hold days. */
export function BillingTerms({ clientId, terms, canEdit }: { clientId: string; terms: BillingTermsValue; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    creditLimit: String(terms.creditLimit),
    billingCycleDays: String(terms.billingCycleDays),
    paymentTermsDays: String(terms.paymentTermsDays),
    holdAfterDays: String(terms.holdAfterDays),
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      creditLimit: Number(form.creditLimit.replace(/,/g, "")),
      billingCycleDays: Number(form.billingCycleDays),
      paymentTermsDays: Number(form.paymentTermsDays),
      holdAfterDays: Number(form.holdAfterDays),
    };
    if (!Number.isFinite(body.creditLimit) || body.creditLimit < 0) return toast.error("Enter a credit limit of zero or more.");
    if (!Number.isInteger(body.billingCycleDays) || body.billingCycleDays < 1 || body.billingCycleDays > 365) return toast.error("The billing cycle is 1 to 365 days.");
    if (!Number.isInteger(body.paymentTermsDays) || body.paymentTermsDays < 0 || body.paymentTermsDays > 180) return toast.error("Payment terms are 0 to 180 days.");
    if (!Number.isInteger(body.holdAfterDays) || body.holdAfterDays < 1 || body.holdAfterDays > 90) return toast.error("Hold after 1 to 90 days overdue.");
    setBusy(true);
    const res = await apiPatch(`/api/tenant/clients/${clientId}`, body);
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success("Billing terms saved.");
    setOpen(false);
    router.refresh();
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      <dl className="flex flex-wrap gap-x-6 gap-y-1">
        <div><dt className="text-xs text-muted-foreground">Credit limit</dt><dd className="tabular-nums">₦{terms.creditLimit.toLocaleString("en-NG", { minimumFractionDigits: 2 })}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Invoiced every</dt><dd>{terms.billingCycleDays} days</dd></div>
        <div><dt className="text-xs text-muted-foreground">Payment due</dt><dd>{terms.paymentTermsDays === 0 ? "On issue" : `${terms.paymentTermsDays} days after issue`}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Credit hold</dt><dd>{terms.holdAfterDays} days overdue</dd></div>
      </dl>
      {canEdit ? <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Edit billing terms</Button> : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Billing terms</DialogTitle>
            <DialogDescription>Apply to invoices issued from now on. Invoices already issued keep their due date.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bt-limit">Credit limit (₦)</Label>
              <Input id="bt-limit" inputMode="decimal" required value={form.creditLimit} onChange={set("creditLimit")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bt-cycle">Invoice every (days)</Label>
              <Input id="bt-cycle" type="number" min={1} max={365} required value={form.billingCycleDays} onChange={set("billingCycleDays")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bt-terms">Payment due (days after issue)</Label>
              <Input id="bt-terms" type="number" min={0} max={180} required value={form.paymentTermsDays} onChange={set("paymentTermsDays")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bt-hold">Put credit on hold after (days overdue)</Label>
              <Input id="bt-hold" type="number" min={1} max={90} required value={form.holdAfterDays} onChange={set("holdAfterDays")} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
