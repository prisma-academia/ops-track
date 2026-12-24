"use client";

import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiPost } from "@/lib/client/api";

type Started = { verificationId: string; sentTo: string; expiresAt: string; dryRun: boolean };

/**
 * SS-002: confirm the saved mobile number with a code sent by text message
 * (Termii). Hidden while the number field has unsaved changes.
 */
export function PhoneVerify({ phone, verifiedAt, dirty, onVerified }: { phone: string | null; verifiedAt: string | Date | null | undefined; dirty: boolean; onVerified: (at: string) => void }) {
  const [started, setStarted] = useState<Started | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  if (!phone || dirty) return null;

  if (verifiedAt) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Badge variant="outline" className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          <BadgeCheck className="size-3.5" /> Confirmed
        </Badge>
        <span>on {new Date(verifiedAt).toLocaleDateString()}</span>
      </div>
    );
  }

  const send = async () => {
    setBusy(true);
    const res = await apiPost<Started>("/api/tenant/users/me/phone-verification", {});
    setBusy(false);
    if (res.error || !res.data) {
      toast.error(res.error?.message ?? "The code could not be sent.");
      return;
    }
    setStarted(res.data);
    setCode("");
    toast.success(res.data.dryRun ? "Text messages are not set up here: nothing was sent. Use 000000 on a development server." : `Code sent to ${res.data.sentTo}.`);
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!started) return;
    setBusy(true);
    const res = await apiPost<{ verified: true; verifiedAt: string }>("/api/tenant/users/me/phone-verification/confirm", { verificationId: started.verificationId, code: code.trim() });
    setBusy(false);
    if (res.error || !res.data) {
      toast.error(res.error?.message ?? "That code is not right.");
      return;
    }
    setStarted(null);
    toast.success("Mobile number confirmed.");
    onVerified(res.data.verifiedAt);
  };

  return (
    <div className="max-w-md space-y-3 rounded-lg border border-border/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <Badge variant="outline" className="text-muted-foreground">Not confirmed</Badge>
          <span className="text-muted-foreground">Confirm it to get SMS alerts you can rely on.</span>
        </div>
      </div>
      {started ? (
        <form onSubmit={confirm} className="flex items-end gap-2">
          <div className="flex-1 space-y-1">
            <label htmlFor="phone-code" className="text-xs text-muted-foreground">
              Code sent to {started.sentTo} (valid 10 minutes)
            </label>
            <Input id="phone-code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="h-9" />
          </div>
          <Button type="submit" size="sm" disabled={busy || code.length < 4}>Confirm</Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={send}>Resend</Button>
        </form>
      ) : (
        <Button type="button" size="sm" variant="outline" className="gap-2" disabled={busy} onClick={send}>
          <MessageSquareText className="size-4" /> Text me a code
        </Button>
      )}
    </div>
  );
}
