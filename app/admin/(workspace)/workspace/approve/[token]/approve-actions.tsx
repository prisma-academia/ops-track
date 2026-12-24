"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";

/** NOT-005: approve or reject from a notification link (password again for large amounts). */
export function ApproveActions({ token, amountLabel, needsPassword }: { token: string; amountLabel: string; needsPassword: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function decide(decision: "approve" | "reject") {
    if (decision === "approve" && needsPassword && !password) {
      setNote({ ok: false, text: "Enter your password to approve an amount this large." });
      return;
    }
    const ok = await confirm(
      decision === "approve"
        ? { title: `Approve ${amountLabel}?`, description: "Approving records the payment. It can't be undone; a wrong approval has to be voided.", confirmLabel: "Approve" }
        : { title: `Reject ${amountLabel}?`, description: "The person who recorded it can fix it and submit it again.", confirmLabel: "Reject", destructive: true },
    );
    if (!ok) return;
    setBusy(decision);
    setNote(null);
    const res = await apiPost<{ status: string }>("/api/tenant/action-links", { token, decision, password: decision === "approve" && needsPassword ? password : null });
    setBusy(null);
    if (res.error) {
      setNote({ ok: false, text: res.error.message });
      return;
    }
    setNote({ ok: true, text: decision === "approve" ? "Approved. The payment has been recorded." : "Rejected. The person who recorded it can fix it and submit it again." });
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {needsPassword && (
        <div className="space-y-2">
          <Label htmlFor="approve-password">Your password</Label>
          <PasswordInput id="approve-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="text-xs text-muted-foreground">Large amounts need your password again before they can be approved from a link.</p>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => void decide("approve")} disabled={busy !== null}>{busy === "approve" ? "Approving…" : "Approve"}</Button>
        <Button variant="outline" onClick={() => void decide("reject")} disabled={busy !== null}>{busy === "reject" ? "Rejecting…" : "Reject"}</Button>
      </div>
      {note && (
        <p role={note.ok ? "status" : "alert"} className={note.ok ? "text-sm" : "text-sm text-destructive"}>
          {note.text}
        </p>
      )}
      {confirmDialog}
    </div>
  );
}
