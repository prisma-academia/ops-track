"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

type Action = "submit" | "sync_payment" | "submit_note";
const LABEL: Record<Action, { idle: string; busy: string; done: string }> = {
  submit: { idle: "Send to NRS now", busy: "Sending…", done: "Sent: the invoice has its IRN." },
  sync_payment: { idle: "Report payment to NRS", busy: "Reporting…", done: "NRS has the payment status." },
  submit_note: { idle: "Send credit note to NRS", busy: "Sending…", done: "Sent: the credit note has its IRN." },
};

/** FIN-011: send the invoice (or one of its credit notes) to NRS now, or report its payment status. */
export function EInvoiceRetry({ invoiceId, action = "submit", noteId }: { invoiceId: string; action?: Action; noteId?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const label = LABEL[action];
  async function send() {
    setBusy(true);
    const res = await apiPost<{ outcome: { status: string; error?: string | null } }>(`/api/tenant/clients/invoices/${invoiceId}/e-invoice`, { action, ...(noteId ? { noteId } : {}) });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    const status = res.data?.outcome.status;
    if (status === "SUBMITTED" || status === "SYNCED") toast.success(label.done);
    else if (status === "SKIPPED") toast.info(res.data?.outcome.error ?? "Nothing new to send.");
    else toast.error(res.data?.outcome.error ?? "It didn't go through.");
    router.refresh();
  }
  return (
    <Button size="sm" variant="outline" className="w-fit print:hidden" disabled={busy} onClick={() => void send()}>
      {busy ? label.busy : label.idle}
    </Button>
  );
}
