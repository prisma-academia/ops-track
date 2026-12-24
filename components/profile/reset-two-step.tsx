"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { apiDelete } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";

/** ID-005: the owner resets a staff member's authenticator (lost phone). Shown only when it is on. */
export function ResetTwoStep({ userId, name }: { userId: string; name: string }) {
  const router = useRouter();
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = useState(false);

  async function reset() {
    const ok = await confirm({
      title: `Reset two-step sign-in for ${name}?`,
      description: "They are signed out everywhere and sign in with their password alone. They can set up their authenticator again on their profile.",
      confirmLabel: "Reset",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const res = await apiDelete(`/api/tenant/users/${userId}/mfa`);
    setBusy(false);
    if (res.error) {
      // step_up_required opens the authenticator prompt; reset again after.
      if (res.error.code !== "step_up_required") toast.error(res.error.message);
      return;
    }
    toast.success("Two-step sign-in was reset.");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
      {dialog}
      <span>Two-step sign-in is on for this person.</span>
      <Button size="sm" variant="outline" className="gap-2" disabled={busy} onClick={reset}>
        <ShieldOff className="size-4" aria-hidden /> {busy ? "Resetting…" : "Reset two-step sign-in"}
      </Button>
    </div>
  );
}
