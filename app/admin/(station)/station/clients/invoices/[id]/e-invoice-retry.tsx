"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

/** FIN-011: send the invoice to NRS now (first try or a retry after a failure). */
export function EInvoiceRetry({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    const res = await apiPost<{ outcome: { status: string; error?: string | null } }>(`/api/tenant/clients/invoices/${invoiceId}/e-invoice`, {});
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    if (res.data?.outcome.status === "SUBMITTED") toast.success("Sent: the invoice has its IRN.");
    else toast.error(res.data?.outcome.error ?? "It didn't go through.");
    router.refresh();
  }
  return (
    <Button size="sm" variant="outline" className="w-fit print:hidden" disabled={busy} onClick={() => void send()}>
      {busy ? "Sending…" : "Send to NRS now"}
    </Button>
  );
}
