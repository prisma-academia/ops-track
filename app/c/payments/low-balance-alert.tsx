"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { MoneyInput, useConfirm } from "@/components/ds";
import { formatMoney } from "@/lib/format";

/**
 * COM-004: the prepaid low-balance alert. The account login gets one e-mail
 * (and WhatsApp when the workspace has it) when the balance drops below the
 * amount, and again only after the balance has been topped back up.
 */
export function LowBalanceAlert({ amount, balance, alertedAt, canEdit }: { amount: number | null; balance: number; alertedAt: string | null; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(amount !== null ? amount.toFixed(2) : "");
  const [pending, setPending] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  async function save(next: number | null) {
    setPending(true);
    const res = await apiPatch("/api/client/alerts", { lowBalanceAmount: next });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(next === null ? "Low-balance alert switched off" : `We'll tell you when the balance drops below ${formatMoney(next)}`);
    router.refresh();
  }

  async function switchOff() {
    if (!(await confirm({ title: "Switch off the low-balance alert?", description: "You won't hear from us when the prepaid balance runs low.", confirmLabel: "Switch off" }))) return;
    setValue("");
    await save(null);
  }

  const n = Number(value);
  return (
    <section aria-labelledby="low-balance-h" className="rounded-xl border border-border bg-card p-4">
      <h2 id="low-balance-h" className="text-sm font-semibold">Low-balance alert</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {amount !== null
          ? `On: we e-mail you once when the prepaid balance drops below ${formatMoney(amount)}.`
          : "Off. Choose an amount and we e-mail you once when the prepaid balance drops below it."}
        {amount !== null && alertedAt && balance < amount ? " The balance is below it now; top up to re-arm the alert." : ""}
      </p>
      {canEdit ? (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (n > 0) void save(n);
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="low-balance-amount" className="text-xs text-muted-foreground">Alert below</Label>
            <MoneyInput id="low-balance-amount" value={value} onValueChange={setValue} className="w-48" />
          </div>
          <Button type="submit" size="sm" disabled={pending || !(n > 0)}>{pending ? "Saving…" : "Save"}</Button>
          {amount !== null ? <Button type="button" size="sm" variant="outline" disabled={pending} onClick={switchOff}>Switch off</Button> : null}
        </form>
      ) : null}
      {confirmDialog}
    </section>
  );
}
