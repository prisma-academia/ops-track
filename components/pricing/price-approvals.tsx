"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** PRC-001: proposed price changes waiting for a second person, and recent decisions. */

type Change = {
  id: string;
  station: string;
  productType: string;
  pricePerLiter: number;
  previousPrice: number | null;
  deviationPct: number | null;
  effectiveFrom: string;
  state: "PROPOSED" | "SCHEDULED" | "EFFECTIVE" | "SUPERSEDED" | "REJECTED" | "CANCELLED";
  source: string;
  reason: string | null;
  decisionNote: string | null;
  proposedBy: string | null;
  decidedBy: string | null;
  mine: boolean;
};
type Data = { pending: Change[]; recent: Change[] };

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const STATE: Record<Change["state"], string> = { PROPOSED: "Waiting", SCHEDULED: "Scheduled", EFFECTIVE: "In effect", SUPERSEDED: "Replaced", REJECTED: "Rejected", CANCELLED: "Withdrawn" };

function Move({ c }: { c: Change }) {
  if (c.previousPrice == null || c.deviationPct == null) return <span className="text-muted-foreground">first price</span>;
  const up = c.deviationPct >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      from {naira(c.previousPrice)} <Icon className="size-3.5" aria-hidden /> {up ? "+" : ""}
      {c.deviationPct}%
    </span>
  );
}

export function PriceApprovals({ canDecide, isOwner }: { canDecide: boolean; isOwner: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Data>("/api/tenant/prices/changes");
    if (!res.error && res.data) setData(res.data);
  }, []);

  useEffect(() => {
    let live = true;
    void apiGet<Data>("/api/tenant/prices/changes").then((res) => {
      if (live && !res.error && res.data) setData(res.data);
    });
    return () => {
      live = false;
    };
  }, []);

  async function decide(c: Change, action: "approve" | "reject" | "cancel") {
    setBusy(c.id);
    setMessage(null);
    const res = await apiPost(`/api/tenant/prices/changes/${c.id}`, { action, note: action === "reject" ? note : null });
    setBusy(null);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setMessage({ ok: true, text: action === "approve" ? `${c.station} ${c.productType} set to ${naira(c.pricePerLiter)}.` : action === "reject" ? "Price change rejected." : "Price change withdrawn." });
    setRejecting(null);
    setNote("");
    await load();
    router.refresh();
  }

  if (!data || (data.pending.length === 0 && data.recent.length === 0)) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Price changes</CardTitle>
        <CardDescription>
          Changes beyond the allowed jump, or proposed by someone without price rights, wait here for a second person. Approving late never back-dates a price.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {data.pending.length === 0 ? <p className="text-sm text-muted-foreground">Nothing waiting for approval.</p> : null}
        {data.pending.map((c) => {
          const mayDecide = canDecide && (!c.mine || isOwner);
          return (
            <div key={c.id} className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">
                  {c.station} · {c.productType} → {naira(c.pricePerLiter)}
                </span>
                <Move c={c} />
              </div>
              <p className="text-muted-foreground">
                From {when(c.effectiveFrom)} · proposed by {c.proposedBy}
                {c.reason ? ` · “${c.reason}”` : ""}
              </p>
              {rejecting === c.id ? (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex min-w-60 flex-1 flex-col gap-1">
                    <Label htmlFor={`price-reject-${c.id}`} className="text-xs">Why reject it?</Label>
                    <Input id={`price-reject-${c.id}`} autoFocus maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                  </div>
                  <Button size="sm" variant="destructive" disabled={busy === c.id || !note.trim()} onClick={() => void decide(c, "reject")}>Reject</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {mayDecide ? (
                    <>
                      <Button size="sm" disabled={busy === c.id} onClick={() => void decide(c, "approve")}>Approve</Button>
                      <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => setRejecting(c.id)}>Reject…</Button>
                    </>
                  ) : c.mine ? (
                    <span className="self-center text-xs text-muted-foreground">Someone else with price rights must approve this.</span>
                  ) : null}
                  {c.mine ? (
                    <Button size="sm" variant="ghost" disabled={busy === c.id} onClick={() => void decide(c, "cancel")}>Withdraw</Button>
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
        {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}
        {data.recent.length ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Recent changes ({data.recent.length})</summary>
            <ul className="mt-2 divide-y divide-border">
              {data.recent.map((c) => (
                <li key={c.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    {c.station} · {c.productType} {naira(c.pricePerLiter)} <span className="text-muted-foreground">from {when(c.effectiveFrom)}</span>
                  </span>
                  <span className="text-muted-foreground">
                    {STATE[c.state]}
                    {c.decidedBy && c.decidedBy !== c.proposedBy ? ` · approved by ${c.decidedBy}` : ""}
                    {c.decisionNote ? ` · “${c.decisionNote}”` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}
