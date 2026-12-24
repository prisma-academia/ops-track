"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** FLT-012: dispute a settlement that is waiting for approval, with the reason. Q20: also an approved one (fixes go on the next statement). */
export function DisputeButton({ settlementId, trip, approved = false }: { settlementId: string; trip: string; approved?: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    if (reason.trim().length < 5) return void toast.error("Say what is wrong (at least 5 characters).");
    const ok = await confirm({
      title: `Dispute the settlement for ${trip}?`,
      description: approved
        ? "The settlement stays approved. The company is told and decides; if they agree, the correction is added to your next statement."
        : "The company is told and works the figures out again. It can't be approved until then.",
      confirmLabel: "Send dispute",
    });
    if (!ok) return;
    setBusy(true);
    const res = await apiPost(`/api/partner/settlements/${settlementId}/dispute`, { reason: reason.trim() });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Dispute sent.");
    setOpen(false);
    router.refresh();
  }

  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Dispute</Button>;
  return (
    <div className="grid gap-2">
      {confirmDialog}
      <Label htmlFor={`dispute-${settlementId}`}>What is wrong?</Label>
      <Textarea id={`dispute-${settlementId}`} rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the shortage at the second drop was measured wrongly; our dip shows 30 L, not 120 L." />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => void send()}>{busy ? "Sending…" : "Send dispute"}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
