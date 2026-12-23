"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/form-field";

/** COM-003: a team member sets their password from the invite link. */
export function AcceptInviteForm({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 12) return setError("At least 12 characters.");
    if (password !== confirm) return setError("Passwords do not match.");
    setError(null);
    setBusy(true);
    const res = await apiPost<{ redirect: string }>("/api/auth/client-invite", { token, password });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Password set. Sign in with your e-mail.");
    window.location.assign(res.data?.redirect ?? "/auth/login");
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <FormField label="Password" htmlFor="pw" required error={error ?? undefined}>
          <PasswordInput id="pw" autoComplete="new-password" className="dark:bg-background h-9 shadow-xs" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
        <FormField label="Confirm password" htmlFor="cf" required>
          <PasswordInput id="cf" autoComplete="new-password" className="dark:bg-background h-9 shadow-xs" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </FormField>
      </div>
      <Button type="submit" size="lg" disabled={busy} className="rounded-lg h-10 w-full">{busy ? "Saving…" : "Set password"}</Button>
    </form>
  );
}
