"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, Mail } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ds/confirm-dialog";

/** R2-1 (FIN-002): download a credit note as the server PDF, or e-mail it to the client. */
export function CreditNoteActions({ invoiceId, noteId, number, email, canWrite }: { invoiceId: string; noteId: string; number: string; email: string | null; canWrite: boolean }) {
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  async function send() {
    if (!email) { toast.error("This client has no e-mail address. Add one on the client's page first."); return; }
    const ok = await confirm({ title: `E-mail credit note ${number}?`, description: `The PDF goes to ${email}.`, confirmLabel: "Send e-mail" });
    if (!ok) return;
    setBusy(true);
    const res = await apiPost<{ sentTo: string }>(`/api/tenant/clients/invoices/${invoiceId}/credit-notes/${noteId}/email`, {});
    setBusy(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`Credit note sent to ${res.data?.sentTo ?? email}`);
  }

  return (
    <span className="inline-flex items-center gap-1 print:hidden">
      <Button asChild size="sm" variant="ghost" className="h-7 px-2">
        <a href={`/api/tenant/documents/credit_note/${encodeURIComponent(noteId)}`} aria-label={`Download credit note ${number} as PDF`}><Download className="size-3.5" />PDF</a>
      </Button>
      {canWrite ? (
        <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy} onClick={() => void send()} aria-label={`E-mail credit note ${number} to the client`}>
          <Mail className="size-3.5" />{busy ? "Sending…" : "E-mail"}
        </Button>
      ) : null}
      {confirmDialog}
    </span>
  );
}
