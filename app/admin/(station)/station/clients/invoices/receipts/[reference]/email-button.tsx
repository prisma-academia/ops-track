"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ds";

/** FIN-002: e-mail this receipt to the client (again). */
export function EmailReceiptButton({ reference, email }: { reference: string; email: string }) {
  const [confirm, confirmDialog] = useConfirm();
  const [pending, setPending] = useState(false);
  async function send() {
    const ok = await confirm({
      title: "E-mail this receipt?",
      description: `The receipt goes to ${email}: what was received, where it went and what the client owes now.`,
      confirmLabel: "Send receipt",
    });
    if (!ok) return;
    setPending(true);
    const res = await apiPost<{ sentTo: string }>(`/api/tenant/finance/receipts/${encodeURIComponent(reference)}/email`, {});
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`Receipt sent to ${res.data?.sentTo ?? email}`);
  }
  return (
    <>
      {confirmDialog}
      <Button variant="outline" size="sm" disabled={pending} onClick={send}>{pending ? "Sending…" : "E-mail receipt"}</Button>
    </>
  );
}
