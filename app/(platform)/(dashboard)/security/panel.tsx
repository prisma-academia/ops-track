"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Setup = { secret: string; uri: string; qrDataUrl: string };

export function SecurityPanel({ enabledAt, recoveryLeft }: { enabledAt: string | null; recoveryLeft: number }) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call<T>(url: string, body: unknown, then: (d: T) => void) {
    setPending(true);
    setError(null);
    const res = await apiPost<T>(url, body);
    setPending(false);
    if (res.error) return setError(res.error.message);
    if (res.data) then(res.data);
  }

  if (recovery) {
    return (
      <Card className="shadow-xs">
        <CardHeader>
          <CardTitle className="text-base">Save your recovery codes</CardTitle>
          <CardDescription>Each code signs you in once if you lose your phone. They are shown only now: keep them somewhere safe, away from your phone.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ul className="grid grid-cols-2 gap-2 rounded-md border border-border p-4 font-mono text-sm">
            {recovery.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigator.clipboard.writeText(recovery.join("\n"))}>
              Copy codes
            </Button>
            <Button
              onClick={() => {
                setRecovery(null);
                router.refresh();
              }}
            >
              I’ve saved them
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (enabledAt) {
    return (
      <Card className="shadow-xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden /> Two-step sign-in is on
          </CardTitle>
          <CardDescription>
            Since {new Date(enabledAt).toLocaleDateString("en-NG", { dateStyle: "medium" })}. {recoveryLeft} recovery code{recoveryLeft === 1 ? "" : "s"} left.
            Sensitive actions ask for a fresh code every 10 minutes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void call("/api/auth/mfa/disable", { code }, () => router.refresh());
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="disable-code">Current code, to turn it off</Label>
              <Input id="disable-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="font-mono" />
            </div>
            <Button type="submit" variant="outline" disabled={pending || code.length !== 6} className="gap-2">
              <ShieldOff className="size-4" aria-hidden /> Turn off
            </Button>
          </form>
          {error ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p> : null}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="shadow-xs">
      <CardHeader>
        <CardTitle className="text-base">Two-step sign-in</CardTitle>
        <CardDescription>Ask for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, …) after your password.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!setup ? (
          <Button className="w-fit" disabled={pending} onClick={() => void call<Setup>("/api/auth/mfa/setup", {}, setSetup)}>
            Set up
          </Button>
        ) : (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>Scan this QR code with your authenticator app.</li>
              <li>Enter the 6-digit code it shows.</li>
            </ol>
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing to optimise */}
            <img src={setup.qrDataUrl} alt="QR code for your authenticator app" width={220} height={220} className="rounded-md border border-border bg-white p-2" />
            <p className="text-xs text-muted-foreground">
              Can’t scan? Enter this key: <span className="select-all font-mono">{setup.secret}</span>
            </p>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                void call<{ recoveryCodes: string[] }>("/api/auth/mfa/enable", { code }, (d) => {
                  setCode("");
                  setRecovery(d.recoveryCodes);
                });
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor="enable-code">Code from the app</Label>
                <Input id="enable-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="font-mono" />
              </div>
              <Button type="submit" disabled={pending || code.length !== 6}>
                Turn on
              </Button>
            </form>
          </>
        )}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}
