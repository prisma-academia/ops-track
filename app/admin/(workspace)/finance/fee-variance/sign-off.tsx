"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

/** DM-009: sign the fee variance report off as reviewed (in-page confirm, no dialog). */
export function FeeVarianceSignOff({ asOf, fingerprint, rows }: { asOf: string; fingerprint: string; rows: number }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function sign() {
    setPending(true);
    const res = await apiPost("/api/tenant/ledger/fee-variance", { asOf, fingerprint, note: note || undefined });
    setPending(false);
    setConfirming(false);
    if (res.error) {
      toast.error(res.error.message);
      if (res.error.code === "variance_report_changed") router.refresh();
      return;
    }
    toast.success("Signed off. You can now post opening balances.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Note for the record (optional)</span>
        <span className="text-xs text-muted-foreground">For example: which differences you accept, and which you will correct with a journal after cut-over.</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} className="rounded-md border bg-background p-2" />
      </label>
      {confirming ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>Sign off {rows} trip difference{rows === 1 ? "" : "s"} as reviewed at {asOf}?</span>
          <Button type="button" size="sm" onClick={sign} disabled={pending} aria-busy={pending}>{pending ? "Signing…" : "Yes, sign off"}</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(false)} disabled={pending}>Cancel</Button>
        </div>
      ) : (
        <div>
          <Button type="button" size="sm" onClick={() => setConfirming(true)}>Sign off this report</Button>
        </div>
      )}
    </div>
  );
}
