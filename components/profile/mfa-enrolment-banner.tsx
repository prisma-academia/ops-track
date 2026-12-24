"use client";

import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import { useFormat } from "@/components/format-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TwoStepCard } from "@/components/profile/two-step-card";

/**
 * Q5 follow-up: the enrolment grace period is running. A banner on every
 * workspace page with the deadline and a "Set up now" button; changes still
 * work until the deadline, then the blocking prompt (MfaEnrolmentPrompt)
 * takes over.
 */
export function MfaEnrolmentBanner({ isOwner, policy, deadline }: { isOwner: boolean; policy: "owners" | "all" | "optional"; deadline: string }) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const who = policy === "all" ? "This workspace requires two-step sign-in for everyone." : isOwner ? "Workspace owners must use two-step sign-in." : "This workspace requires two-step sign-in for your role.";

  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-300/60 bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
      <ShieldAlert className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {who} Set it up by <strong>{fmt.longDate(deadline)}</strong>. After that you can still look around, but changes are blocked until it is on.
      </p>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Set up now
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Set up two-step sign-in</DialogTitle>
            <DialogDescription>It takes a minute with an authenticator app on your phone.</DialogDescription>
          </DialogHeader>
          <TwoStepCard
            onEnabled={() => {
              setOpen(false);
              window.location.reload();
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
