"use client";

import { useState } from "react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Verified = { verified: true; method: "totp" | "recovery"; redirect: string };

/** ID-005: authenticator or recovery code, posted to /api/auth/mfa/verify. */
export function MfaCodeForm({ onVerified, submitLabel = "Continue", loginPath = "/auth/login" }: { onVerified: (r: Verified) => void; submitLabel?: string; /** Where a locked-out sign-in starts again (workspace: /admin/auth/login). */ loginPath?: string }) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const res = await apiPost<Verified>("/api/auth/mfa/verify", useRecovery ? { recoveryCode: value } : { code: value });
    setPending(false);
    if (res.error) {
      setError(res.error.message);
      setValue("");
      if (res.error.code === "mfa_locked") window.location.assign(loginPath);
      return;
    }
    if (res.data) onVerified(res.data);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Label htmlFor="mfa-code">{useRecovery ? "Recovery code" : "6-digit code from your authenticator app"}</Label>
      <Input
        id="mfa-code"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        inputMode={useRecovery ? "text" : "numeric"}
        autoComplete="one-time-code"
        autoFocus
        maxLength={useRecovery ? 20 : 6}
        placeholder={useRecovery ? "xxxxx-xxxxx" : "123456"}
        aria-invalid={!!error}
        aria-describedby={error ? "mfa-error" : undefined}
        className="font-mono tracking-widest"
      />
      {error ? (
        <p id="mfa-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending || value.trim().length < (useRecovery ? 10 : 6)}>
        {pending ? "Checking…" : submitLabel}
      </Button>
      <button
        type="button"
        className="w-fit text-sm text-muted-foreground underline-offset-2 hover:underline"
        onClick={() => {
          setUseRecovery((v) => !v);
          setValue("");
          setError(null);
        }}
      >
        {useRecovery ? "Use the authenticator app instead" : "Lost your phone? Use a recovery code"}
      </button>
    </form>
  );
}
