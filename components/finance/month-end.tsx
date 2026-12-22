"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleDashed, Lock } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type Item = { key: string; label: string; open: number; href: string };
type State = { period: string; status: string; ended: boolean; version: number; closedAt: string | null; reopenReason: string | null; checklist: Item[]; ready: boolean; allowed: string[] };

const STATUS: Record<string, string> = { OPEN: "Open", SOFT_CLOSED: "Closing", CLOSED: "Closed", REOPENED: "Reopened" };
const ACTION: Record<string, string> = { start_close: "Start the close", cancel_close: "Cancel the close", close: "Close the month", reopen: "Reopen the month" };

export function MonthEnd({ initial, isOwner }: { initial: State; isOwner: boolean }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const monthName = new Date(`${state.period}-01T12:00:00Z`).toLocaleDateString("en-NG", { month: "long", year: "numeric" });

  async function act(action: string) {
    setBusy(true);
    setError(null);
    const res = await apiPost<State>(`/api/tenant/periods/${state.period}`, { action, version: state.version, ...(action === "reopen" ? { reason } : {}) });
    setBusy(false);
    if (res.error || !res.data) return setError(res.error?.message ?? "Something went wrong.");
    setState(res.data);
    setReason("");
  }

  return (
    <div className="grid max-w-3xl gap-6">
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get("period"); if (v) router.push(`?period=${v}`); }}>
        <div className="flex flex-col gap-1">
          <Label htmlFor="period">Month</Label>
          <Input id="period" name="period" type="month" defaultValue={state.period} className="w-44" />
        </div>
        <Button type="submit" variant="outline">Show</Button>
      </form>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">{monthName}</CardTitle>
          <span className="inline-flex items-center gap-1 text-sm font-medium">
            {state.status === "CLOSED" ? <Lock className="size-4" aria-hidden /> : null}
            {STATUS[state.status] ?? state.status}
          </span>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ul className="flex flex-col gap-2">
            {state.checklist.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2">
                  {c.open === 0 ? <CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> : <CircleDashed className="size-4 text-amber-600" aria-hidden />}
                  {c.label}
                  <span className="sr-only">{c.open === 0 ? "done" : "not done"}</span>
                </span>
                {c.open > 0 ? (
                  <Link href={c.href} className="text-muted-foreground underline-offset-2 hover:underline">{c.open} open</Link>
                ) : (
                  <span className="text-muted-foreground">done</span>
                )}
              </li>
            ))}
          </ul>
          {!state.ended ? <p className="text-sm text-muted-foreground">This month hasn&apos;t ended yet; it can be closed from the 1st of next month.</p> : null}
          {state.reopenReason && state.status !== "CLOSED" ? <p className="text-sm text-muted-foreground">Reopened: {state.reopenReason}</p> : null}
          {isOwner && state.allowed.length ? (
            <div className="flex flex-col gap-3">
              {state.allowed.includes("reopen") ? (
                <div className="flex flex-col gap-1">
                  <Label htmlFor="reopen-reason">Reason for reopening</Label>
                  <Textarea id="reopen-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {state.allowed.map((a) => (
                  <Button key={a} variant={a === "close" ? "default" : "outline"} disabled={busy || (a === "close" && !state.ready) || (a === "reopen" && reason.trim().length < 5)} onClick={() => void act(a)}>
                    {ACTION[a] ?? a}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          {!isOwner ? <p className="text-sm text-muted-foreground">Only the workspace owner can close or reopen a month.</p> : null}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </CardContent>
      </Card>
    </div>
  );
}
