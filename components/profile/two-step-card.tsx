"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * ID-005: optional two-step sign-in (authenticator app) for workspace staff,
 * on the staff profile pages. Same flow as the console's My Security: set up
 * with a QR code, confirm with a first code, see the recovery codes once,
 * turn off with a current code.
 * Q5: when the workspace requires it for this person (owners by default) it
 * can't be turned off here, and `onEnabled` lets the enrolment prompt close.
 */

type Status = { enabled: boolean; enabledAt: string | null; recoveryLeft: number; required?: boolean };
type Setup = { secret: string; uri: string; qrDataUrl: string };

export function TwoStepCard({ onEnabled }: { onEnabled?: () => void } = {}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    void apiGet<Status>("/api/tenant/mfa").then((res) => {
      if (live && res.data) setStatus(res.data);
    });
    return () => {
      live = false;
    };
  }, [tick]);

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
      <Card>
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
            <Button variant="outline" onClick={() => void navigator.clipboard.writeText(recovery.join("\n")).then(() => toast.success("Copied."))}>
              Copy codes
            </Button>
            <Button
              onClick={() => {
                setRecovery(null);
                reload();
                onEnabled?.();
              }}
            >
              I&apos;ve saved them
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!status) return null;

  if (status.enabled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden /> Two-step sign-in is on
          </CardTitle>
          <CardDescription>
            {status.enabledAt ? `Since ${new Date(status.enabledAt).toLocaleDateString(undefined, { dateStyle: "medium" })}. ` : ""}
            {status.recoveryLeft} recovery code{status.recoveryLeft === 1 ? "" : "s"} left. Sensitive actions may ask for a fresh code.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {status.required ? (
            <p className="text-sm text-muted-foreground">Your workspace requires two-step sign-in for your role, so it stays on. Lost your phone? Use a recovery code, or ask the owner to reset it.</p>
          ) : (
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void call("/api/tenant/mfa/disable", { code }, () => {
                setCode("");
                toast.success("Two-step sign-in is off.");
                reload();
              });
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="tenant-disable-code">Current code, to turn it off</Label>
              <Input id="tenant-disable-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="font-mono" />
            </div>
            <Button type="submit" variant="outline" disabled={pending || code.length !== 6} className="gap-2">
              <ShieldOff className="size-4" aria-hidden /> Turn off
            </Button>
          </form>
          )}
          {error ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p> : null}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Two-step sign-in{status.required ? " (required by your workspace)" : ""}</CardTitle>
        <CardDescription>
          Ask for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, …) after your password.
          The mobile app asks for the code too once it supports it; until then, sign in on the web.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!setup ? (
          <Button className="w-fit" disabled={pending} onClick={() => void call<Setup>("/api/tenant/mfa/setup", {}, setSetup)}>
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
              Can&apos;t scan? Enter this key: <span className="select-all font-mono">{setup.secret}</span>
            </p>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                void call<{ recoveryCodes: string[] }>("/api/tenant/mfa/enable", { code }, (d) => {
                  setCode("");
                  setSetup(null);
                  setRecovery(d.recoveryCodes);
                });
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor="tenant-enable-code">Code from the app</Label>
                <Input id="tenant-enable-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="font-mono" />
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
