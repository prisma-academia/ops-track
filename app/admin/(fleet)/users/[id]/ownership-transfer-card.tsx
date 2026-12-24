"use client";

import { useState } from "react";
import { Crown } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Q31 follow-up: the owner hands workspace ownership to this person. Needs a
 * fresh authenticator code (the step-up prompt opens when needed) and their
 * e-mail typed to confirm.
 */
export function OwnershipTransferCard({ userId, email }: { userId: string; email: string }) {
  const [typed, setTyped] = useState("");
  const [keepAccess, setKeepAccess] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, dialog] = useConfirm();
  const matches = typed.trim().toLowerCase() === email.toLowerCase();

  async function run() {
    if (!matches) return;
    const ok = await confirm({
      title: "Make this person the owner?",
      description: keepAccess
        ? "They get full control of the workspace, billing and legal acceptance. You stay a member with every permission but are no longer the owner. Only they can give ownership back."
        : "They get full control of the workspace, billing and legal acceptance. You stay a member with no permissions until someone grants you a role. Only they can give ownership back.",
      confirmLabel: "Hand over ownership",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const res = await apiPost(`/api/tenant/users/${userId}/transfer-ownership`, { confirmEmail: typed.trim(), keepAccess });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    window.location.assign("/admin/command/today");
  }

  return (
    <Card className="border-border/40 shadow-sm">
      {dialog}
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Crown className="size-4 text-amber-600 dark:text-amber-400" aria-hidden /> Hand over ownership
        </CardTitle>
        <CardDescription className="text-xs">
          Make this person the workspace owner. You need two-step sign-in on and a fresh code. They will be asked to set up two-step sign-in too.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="owner-transfer-email">Type their e-mail to confirm</Label>
          <Input id="owner-transfer-email" autoComplete="off" className="sm:w-80" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={email} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={keepAccess} onCheckedChange={(v) => setKeepAccess(v === true)} /> Keep every permission for myself after the hand-over
        </label>
        <Button variant="destructive" size="sm" className="w-fit" disabled={busy || !matches} onClick={() => void run()}>
          Hand over ownership
        </Button>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
