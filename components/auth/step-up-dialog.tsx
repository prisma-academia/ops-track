"use client";

import { useEffect, useState } from "react";
import { STEP_UP_EVENT } from "@/lib/client/api";
import { MfaCodeForm } from "@/components/auth/mfa-code-form";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** ID-005: prompts for an authenticator code when an action needs a recent one. */
export function StepUpDialog({ loginPath }: { loginPath?: string } = {}) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const onStepUp = () => {
      setDone(false);
      setOpen(true);
    };
    window.addEventListener(STEP_UP_EVENT, onStepUp);
    return () => window.removeEventListener(STEP_UP_EVENT, onStepUp);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{done ? "Confirmed" : "Confirm it’s you"}</DialogTitle>
          <DialogDescription>
            {done
              ? "You’re confirmed for the next 10 minutes. Run the action again."
              : "This action needs a fresh code from your authenticator app."}
          </DialogDescription>
        </DialogHeader>
        {done ? null : <MfaCodeForm submitLabel="Confirm" loginPath={loginPath} onVerified={() => setDone(true)} />}
      </DialogContent>
    </Dialog>
  );
}
