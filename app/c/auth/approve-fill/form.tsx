"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** COM-002: approve or decline the waiting fill from the link. */
export function ApproveFillForm({ token }: { token: string }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function decide(approve: boolean) {
    setBusy(true);
    const res = await apiPost<{ status: string }>("/api/client/approve-link", { token, approve, note: note.trim() || undefined });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    setDone(approve ? "Approved. The station can pump the fill now." : "Declined. The station has been told not to pump it.");
  }

  if (done) return <p role="status" className="text-center text-sm font-medium">{done}</p>;
  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1">
        <Label htmlFor="note">Note for the station (optional)</Label>
        <Input id="note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="outline" size="lg" disabled={busy} onClick={() => decide(false)}>Decline</Button>
        <Button type="button" size="lg" disabled={busy} onClick={() => decide(true)}>{busy ? "Saving…" : "Approve"}</Button>
      </div>
    </div>
  );
}
