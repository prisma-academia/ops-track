"use client";

import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TwoStepCard } from "@/components/profile/two-step-card";

/**
 * Q5 (ID-005): the workspace requires two-step sign-in for this person (owners
 * by default) and they haven't set it up. Shown on every workspace page until
 * they do; changes are refused meanwhile (mfa_enrolment_required). It can't be
 * dismissed, only completed or left by signing out.
 */
export function MfaEnrolmentPrompt({ isOwner, policy }: { isOwner: boolean; policy: "owners" | "all" | "optional" }) {
  const [open, setOpen] = useState(true);
  const [leaving, setLeaving] = useState(false);
  const why = policy === "all" ? "This workspace requires two-step sign-in for everyone." : isOwner ? "Workspace owners must use two-step sign-in." : "This workspace requires two-step sign-in for your role.";

  async function signOut() {
    setLeaving(true);
    await apiPost("/api/auth/logout", {}, { headers: { "x-logout-context": "tenant-admin" } });
    window.location.assign("/admin/auth/login");
  }

  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent showCloseButton={false} className="max-h-[90vh] overflow-y-auto sm:max-w-lg" onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-amber-600 dark:text-amber-400" aria-hidden /> Set up two-step sign-in
          </DialogTitle>
          <DialogDescription>
            {why} It takes a minute with an authenticator app on your phone. Until it is on you can look around, but changes are blocked.
          </DialogDescription>
        </DialogHeader>
        <TwoStepCard
          onEnabled={() => {
            setOpen(false);
            window.location.reload();
          }}
        />
        <Button variant="ghost" className="w-fit" disabled={leaving} onClick={() => void signOut()}>
          Sign out instead
        </Button>
      </DialogContent>
    </Dialog>
  );
}
