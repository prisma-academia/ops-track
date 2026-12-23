"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ds";

/** FIN-003: send one payment reminder now (at most once a day per invoice). */
export function RemindButton({ invoiceId, invoiceNumber, email }: { invoiceId: string; invoiceNumber: string; email: string }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [pending, setPending] = useState(false);
  async function send() {
    const ok = await confirm({
      title: `Send a reminder for ${invoiceNumber}?`,
      description: `An e-mail goes to ${email} with the amount owed, where to pay and the code to quote. The daily reminders carry on as normal.`,
      confirmLabel: "Send reminder",
    });
    if (!ok) return;
    setPending(true);
    const res = await apiPost<{ sentTo: string }>(`/api/tenant/finance/invoices/${invoiceId}/remind`, {});
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`Reminder sent to ${res.data?.sentTo ?? email}`);
    router.refresh();
  }
  return (
    <>
      {confirmDialog}
      <Button variant="ghost" size="sm" disabled={pending} onClick={send}>{pending ? "Sending…" : "Remind"}</Button>
    </>
  );
}
