"use client";

import { useState } from "react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/form-field";

/** FLT-012: transporter portal sign-in. */
export function PartnerLoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await apiPost<{ redirect: string }>("/api/partner/login", { email, password });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    window.location.assign(res.data?.redirect ?? "/partner");
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <FormField label="E-mail" htmlFor="email">
        <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </FormField>
      <FormField label="Password" htmlFor="password">
        <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </FormField>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" disabled={busy} className="w-full">{busy ? "Signing in…" : "Sign in"}</Button>
      <p className="text-center text-xs text-muted-foreground">Forgot your password? Ask your company&apos;s portal admin or the dispatch team to send you a new link.</p>
    </form>
  );
}
