"use client";

import { useEffect, useState } from "react";
import { LifeBuoy, ShieldAlert } from "lucide-react";
import { apiDelete } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * ID-008 (US-1.4): always visible while OpsTrack support is viewing this
 * workspace. Says who, why, view only or not, and the time left; "End" stops
 * the support session and signs this tab out.
 * Q32: a session that can make changes is red and names the user acted as
 * and the session id every change is logged with.
 */
export function SupportSessionBanner({ staff, reason, readOnly, expiresAt, actingAs = null, sessionId }: { staff: string; reason: string; readOnly: boolean; expiresAt: string; actingAs?: string | null; sessionId?: string }) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [confirm, dialog] = useConfirm();
  const end = new Date(expiresAt).getTime();

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    // The session ends with the support log: send the tab to sign-in when time is up.
    const ms = end - Date.now();
    const t = setTimeout(() => window.location.assign("/admin/auth/login?error=support_ended"), Math.max(0, ms) + 1000);
    return () => clearTimeout(t);
  }, [end]);

  const minutesLeft = Math.max(0, Math.ceil((end - now) / 60_000));

  async function stop() {
    if (!(await confirm({ title: "End the support session?", description: "This tab is signed out. Start a new support session in the console to come back.", confirmLabel: "End session", destructive: true }))) return;
    setBusy(true);
    await apiDelete("/api/tenant/support-session");
    window.location.assign("/admin/auth/login");
  }

  const editing = !readOnly;
  return (
    <div
      role={editing ? "alert" : "status"}
      className={cn(
        "sticky top-0 z-50 flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm",
        editing
          ? "border-red-700 bg-red-600 text-white dark:bg-red-800"
          : "border-amber-500/40 bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
      )}
    >
      {dialog}
      {editing ? <ShieldAlert className="size-4 shrink-0" aria-hidden /> : <LifeBuoy className="size-4 shrink-0" aria-hidden />}
      <span className="font-medium">
        {editing
          ? `OpsTrack support (${staff}) can make changes in this workspace${actingAs ? ` as ${actingAs}` : ""}. Every change is logged.`
          : `OpsTrack support (${staff}) is viewing this workspace${readOnly ? ", view only" : ""}.`}
      </span>
      <span className="min-w-0 truncate" title={reason}>Reason: {reason}</span>
      {editing && sessionId ? <span className="font-mono text-xs opacity-90" title="Support session id on every audit row">Session {sessionId}</span> : null}
      <span className="tabular-nums">{minutesLeft} min left</span>
      <Button size="sm" variant={editing ? "secondary" : "outline"} className="ml-auto h-7" disabled={busy} onClick={() => void stop()}>End support session</Button>
    </div>
  );
}
