"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ds";

/**
 * FIN-009 (D-06): the code the client quotes in a bank transfer narration.
 * Bank reconciliation finds it on the statement and records the payment.
 */
export function PaymentCode({ clientId, code, canEdit }: { clientId: string; code: string | null; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  async function issue(rotate: boolean) {
    if (rotate) {
      const ok = await confirm({ title: "Issue a new transfer code?", description: `Transfers quoting ${code} will no longer be matched to this client automatically. Tell the client the new code.`, confirmLabel: "Issue new code", destructive: true });
      if (!ok) return;
    }
    setBusy(true);
    const res = await apiPost<{ code: string }>(`/api/tenant/clients/${clientId}/payment-code`, { rotate });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(`Transfer code ${res.data?.code}.`);
    router.refresh();
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      {confirmDialog}
      <div>
        <div className="text-xs text-muted-foreground">Transfer code</div>
        {code ? (
          <div><span className="font-mono text-base font-semibold tracking-wider">{code}</span> <span className="text-muted-foreground">Ask the client to put this in the narration when they pay by bank transfer; it is credited to them when the statement is reconciled.</span></div>
        ) : (
          <div className="text-muted-foreground">No code yet. With one, transfers that quote it are credited to this client from the bank statement.</div>
        )}
      </div>
      {canEdit ? (
        code
          ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => issue(true)}>New code</Button>
          : <Button type="button" size="sm" variant="outline" disabled={busy} aria-busy={busy} onClick={() => issue(false)}>Create code</Button>
      ) : null}
    </section>
  );
}
