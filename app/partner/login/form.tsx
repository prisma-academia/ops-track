"use client";

import { useState } from "react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/form-field";

/** FLT-012: transporter portal sign-in, with a self-serve "forgot password" (a new set-password link by e-mail). */
export function PartnerLoginForm() {
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    if (mode === "forgot") {
      const res = await apiPost<{ sent: boolean }>("/api/partner/forgot-password", { email });
      setBusy(false);
      if (res.error) return setError(res.error.message);
      return setSent(true);
    }
    const res = await apiPost<{ redirect: string }>("/api/partner/login", { email, password });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    window.location.assign(res.data?.redirect ?? "/partner");
  }

  function switchTo(next: "signin" | "forgot") {
    setMode(next);
    setError(null);
    setSent(false);
  }

  if (mode === "forgot" && sent) {
    return (
      <div className="flex flex-col gap-4 text-center">
        <p role="status" className="text-sm">If <span className="font-medium">{email}</span> has a portal login here, we have e-mailed it a link to set a new password. The link works once and expires in 72 hours.</p>
        <Button type="button" variant="outline" onClick={() => switchTo("signin")}>Back to sign in</Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <FormField label="E-mail" htmlFor="email">
        <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </FormField>
      {mode === "signin" ? (
        <FormField label="Password" htmlFor="password">
          <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
      ) : (
        <p className="text-sm text-muted-foreground">Enter the e-mail you sign in with. We will send a link to set a new password.</p>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" disabled={busy} className="w-full">{mode === "signin" ? (busy ? "Signing in…" : "Sign in") : busy ? "Sending…" : "Send me a link"}</Button>
      {mode === "signin" ? (
        <Button type="button" variant="link" size="sm" onClick={() => switchTo("forgot")}>Forgot your password?</Button>
      ) : (
        <Button type="button" variant="link" size="sm" onClick={() => switchTo("signin")}>Back to sign in</Button>
      )}
    </form>
  );
}
