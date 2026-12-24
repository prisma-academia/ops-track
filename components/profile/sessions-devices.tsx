"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiDelete, apiGet } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * ID-003 (US-2.8): where you are signed in, with "sign out" per row and
 * "sign out everywhere else". Used on the staff profile (`/api/tenant`) and
 * can serve the client portal (`/api/client`).
 */

type SessionRow = {
  handle: string;
  current: boolean;
  label: string;
  kind: "browser" | "app" | "kiosk" | "support";
  platform: string | null;
  appVersion: string | null;
  network: string | null;
  signedInAt: string;
  lastSeenAt: string;
  expiresAt: string;
};

const KIND_LABEL: Record<SessionRow["kind"], string> = { browser: "Browser", app: "Mobile app", kiosk: "Station kiosk", support: "OpsTrack support" };

function when(iso: string): string {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 2) return "Active now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function SessionsDevices({ apiBase = "/api/tenant" }: { apiBase?: "/api/tenant" | "/api/client" | "/api/partner" }) {
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "one"; row: SessionRow } | { kind: "others" } | null>(null);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    void apiGet<{ sessions: SessionRow[] }>(`${apiBase}/sessions`).then((res) => {
      if (!live) return;
      if (res.data) {
        setRows(res.data.sessions);
        setError(null);
      } else setError(res.error?.message ?? "Couldn't load where you're signed in.");
    });
    return () => {
      live = false;
    };
  }, [apiBase, tick]);

  async function run() {
    if (!confirm) return;
    const target = confirm;
    setConfirm(null);
    if (target.kind === "one") {
      setBusy(target.row.handle);
      const res = await apiDelete<{ revoked: boolean; deviceRevoked: boolean }>(`${apiBase}/sessions/${encodeURIComponent(target.row.handle)}`);
      setBusy(null);
      if (res.error) toast.error(res.error.message);
      else toast.success(res.data?.deviceRevoked ? "That device was signed out. It has to sign in again with the password." : "Signed out.");
    } else {
      setBusy("others");
      const res = await apiDelete<{ sessions: number; devices: number }>(`${apiBase}/sessions`);
      setBusy(null);
      if (res.error) toast.error(res.error.message);
      else toast.success(res.data && res.data.sessions + res.data.devices > 0 ? "Signed out everywhere else." : "You weren't signed in anywhere else.");
    }
    load();
  }

  const others = rows?.filter((r) => !r.current).length ?? 0;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-base">Where you&apos;re signed in</CardTitle>
          <CardDescription>Browsers and phones signed in to your account. If you lose a phone or don&apos;t recognise one, sign it out.</CardDescription>
        </div>
        <Button variant="outline" size="sm" disabled={!rows || others === 0 || busy !== null} onClick={() => setConfirm({ kind: "others" })}>
          {busy === "others" ? "Signing out…" : "Sign out everywhere else"}
        </Button>
      </CardHeader>
      <CardContent>
        {!rows ? (
          <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active sign-ins.</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.handle} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="truncate">{r.label}</span>
                    <Badge variant="outline">{KIND_LABEL[r.kind]}</Badge>
                    {r.current ? <Badge>This device</Badge> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {r.current ? "Active now" : when(r.lastSeenAt)}
                    {r.network ? ` · network ${r.network}` : ""}
                    {r.appVersion ? ` · app ${r.appVersion}` : ""}
                    {` · signed in ${new Date(r.signedInAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}
                  </p>
                </div>
                {r.current ? null : (
                  <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirm({ kind: "one", row: r })}>
                    {busy === r.handle ? "Signing out…" : "Sign out"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.kind === "others" ? "Sign out everywhere else?" : "Sign this device out?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "others"
                ? "Every other browser and phone signed in to your account is signed out now. They need your password to sign in again. You stay signed in here."
                : confirm?.kind === "one" && confirm.row.kind === "app"
                  ? "The app on this phone is signed out now and needs your password to sign in again."
                  : "This sign-in ends now."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run()}>Sign out</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
