"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * STN-009 (US-3.9): hand the station over to the next supervisor. The
 * outgoing supervisor counts the cash in the tills and lists open issues; the
 * incoming one accepts (optionally after recounting) or disputes. A
 * difference beyond the cash tolerance is flagged and becomes an exception.
 */

type Issue = { text: string; ticketId?: string | null };
type Handover = {
  id: string;
  status: "PENDING" | "ACCEPTED" | "DISPUTED" | "CANCELLED";
  from: string;
  to: string;
  mineToDecide: boolean;
  mineToCancel: boolean;
  cashExpected: number;
  cashCounted: number;
  difference: number;
  tolerance: number;
  flagged: boolean;
  receiverCount: number | null;
  openIssues: Issue[];
  note: string | null;
  decisionNote: string | null;
  handedAt: string;
  decidedAt: string | null;
  ticketId: string | null;
};
type Board = {
  expectedCash: number;
  tolerance: number;
  openTickets: { id: string; title: string; category: string; severity: string }[];
  candidates: { id: string; name: string }[];
  handovers: Handover[];
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const signed = (n: number) => (n > 0 ? `+${naira(n)}` : n < 0 ? `−${naira(Math.abs(n))}` : naira(0));

function StatusBadge({ h }: { h: Handover }) {
  if (h.status === "PENDING") return <span className="inline-flex items-center gap-1"><Clock className="size-4 text-amber-500" aria-hidden />Waiting for {h.to}</span>;
  if (h.status === "ACCEPTED") return <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Accepted</span>;
  if (h.status === "DISPUTED") return <span className="inline-flex items-center gap-1"><CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />Disputed</span>;
  return <span className="text-muted-foreground">Cancelled</span>;
}

export function ShiftHandover({ stationId, canHandOver }: { stationId: string; canHandOver: boolean }) {
  const url = `/api/tenant/stations/${stationId}/handovers`;
  const [board, setBoard] = useState<Board | null>(null);
  const [form, setForm] = useState({ toUserId: "", cash: "", issues: "", note: "" });
  const [deciding, setDeciding] = useState<{ id: string; recount: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    const res = await apiGet<Board>(url);
    if (res.error) setMessage({ ok: false, text: res.error.message });
    else if (res.data) setBoard(res.data);
  }, [url]);

  useEffect(() => {
    let live = true;
    void apiGet<Board>(url).then((res) => {
      if (!live) return;
      if (res.error) setMessage({ ok: false, text: res.error.message });
      else if (res.data) setBoard(res.data);
    });
    return () => {
      live = false;
    };
  }, [url]);

  async function handOver(e: React.FormEvent) {
    e.preventDefault();
    if (!board) return;
    const counted = Number(form.cash);
    const diff = Math.round((counted - board.expectedCash) * 100) / 100;
    const who = board.candidates.find((c) => c.id === form.toUserId)?.name ?? "them";
    const ok = await confirm({
      title: `Hand over to ${who}?`,
      description: `You counted ${naira(counted)}; the records say ${naira(board.expectedCash)} is in the tills (${signed(diff)}).${Math.abs(diff) > board.tolerance ? ` That is beyond the ${naira(board.tolerance)} tolerance and will be flagged.` : ""} ${who} then accepts or disputes it.`,
      confirmLabel: "Hand over",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const issues = form.issues.split("\n").map((s) => s.trim()).filter(Boolean);
    const res = await apiPost(url, { toUserId: form.toUserId, cashCounted: counted, issues, note: form.note || null });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setMessage({ ok: true, text: `Handed over. ${who} needs to accept it.` });
    setForm({ toUserId: "", cash: "", issues: "", note: "" });
    await load();
  }

  async function decide(h: Handover, action: "accept" | "dispute" | "cancel") {
    if (action === "cancel") {
      const ok = await confirm({ title: "Cancel this handover?", description: "The station stays with the person who handed it over.", confirmLabel: "Cancel handover", destructive: true });
      if (!ok) return;
    }
    setBusy(true);
    setMessage(null);
    const recount = deciding?.id === h.id && deciding.recount !== "" ? Number(deciding.recount) : null;
    const note = deciding?.id === h.id ? deciding.note || null : null;
    const res = await apiPost(`${url}/${h.id}`, { action, receiverCount: recount, note });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setDeciding(null);
    setMessage({ ok: true, text: action === "accept" ? "Handover accepted. The station is yours." : action === "dispute" ? "Handover disputed; an exception was raised." : "Handover cancelled." });
    await load();
  }

  if (!board) return null;
  const pending = board.handovers.find((h) => h.status === "PENDING");
  const counted = Number(form.cash);
  const diff = form.cash === "" ? null : Math.round((counted - board.expectedCash) * 100) / 100;

  return (
    <Card>
      {confirmDialog}
      <CardHeader>
        <CardTitle>Shift handover</CardTitle>
        <CardDescription>Pass the station to the next supervisor with the cash counted and the open issues, so responsibility moves cleanly.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {canHandOver && !pending ? (
          <form onSubmit={handOver} className="flex flex-col gap-3 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor={`ho-to-${stationId}`} className="text-xs">Hand over to</Label>
                <Select value={form.toUserId} onValueChange={(v) => setForm((f) => ({ ...f, toUserId: v }))}>
                  <SelectTrigger id={`ho-to-${stationId}`} className="w-56"><SelectValue placeholder="Choose supervisor" /></SelectTrigger>
                  <SelectContent>{board.candidates.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`ho-cash-${stationId}`} className="text-xs">Cash counted in the tills (₦)</Label>
                <Input id={`ho-cash-${stationId}`} className="w-44" inputMode="decimal" required value={form.cash} onChange={(e) => setForm((f) => ({ ...f, cash: e.target.value }))} />
              </div>
              <p className="pb-2 text-xs text-muted-foreground">
                Records say {naira(board.expectedCash)}
                {diff !== null ? <span className={Math.abs(diff) > board.tolerance ? "ml-1 font-medium text-red-700 dark:text-red-400" : "ml-1"}>({signed(diff)})</span> : null}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`ho-issues-${stationId}`} className="text-xs">Open issues (one per line)</Label>
              <Textarea id={`ho-issues-${stationId}`} rows={3} value={form.issues} onChange={(e) => setForm((f) => ({ ...f, issues: e.target.value }))} placeholder="Pump 2 nozzle B sticking; tanker expected 4 pm" />
              {board.openTickets.length ? (
                <p className="text-xs text-muted-foreground">Also handed over: {board.openTickets.length} open exception{board.openTickets.length === 1 ? "" : "s"} ({board.openTickets.slice(0, 3).map((t) => t.title).join("; ")}{board.openTickets.length > 3 ? "; …" : ""}).</p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`ho-note-${stationId}`} className="text-xs">Note</Label>
              <Input id={`ho-note-${stationId}`} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
            </div>
            <div>
              <Button type="submit" size="sm" disabled={busy || !form.toUserId || form.cash === ""}>Hand over</Button>
            </div>
          </form>
        ) : null}

        {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}

        {board.handovers.length ? (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {board.handovers.map((h) => (
              <li key={h.id} className="flex flex-col gap-2 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">{h.from}</span> → <span className="font-medium">{h.to}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{when(h.handedAt)}</span>
                  </span>
                  <StatusBadge h={h} />
                </div>
                <p className="tabular-nums">
                  Counted {naira(h.cashCounted)} · records {naira(h.cashExpected)} ·{" "}
                  <span className={h.flagged ? "font-medium text-red-700 dark:text-red-400" : undefined}>{signed(h.difference)}{h.flagged ? " (flagged)" : ""}</span>
                  {h.receiverCount != null ? ` · recounted ${naira(h.receiverCount)}` : ""}
                </p>
                {h.openIssues.length ? (
                  <ul className="list-disc pl-5 text-xs text-muted-foreground">
                    {h.openIssues.map((i, k) => (
                      <li key={k}>{i.ticketId ? <a href={`/admin/station/tickets/${i.ticketId}`} className="underline-offset-2 hover:underline">{i.text}</a> : i.text}</li>
                    ))}
                  </ul>
                ) : null}
                {h.note || h.decisionNote ? <p className="text-xs text-muted-foreground">{[h.note, h.decisionNote ? `Reply: ${h.decisionNote}` : null].filter(Boolean).join(" · ")}</p> : null}
                {h.mineToDecide ? (
                  deciding?.id === h.id ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input aria-label="Your count (optional)" placeholder="Your count (₦, optional)" className="h-8 w-44" inputMode="decimal" value={deciding.recount} onChange={(e) => setDeciding((d) => (d ? { ...d, recount: e.target.value } : d))} />
                      <Input aria-label="Note" placeholder="Note (needed to dispute)" className="h-8 w-56" value={deciding.note} onChange={(e) => setDeciding((d) => (d ? { ...d, note: e.target.value } : d))} />
                      <Button size="sm" disabled={busy} onClick={() => void decide(h, "accept")}>Accept</Button>
                      <Button size="sm" variant="destructive" disabled={busy || !deciding.note.trim()} onClick={() => void decide(h, "dispute")}>Dispute</Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeciding(null)}>Close</Button>
                    </div>
                  ) : (
                    <div>
                      <Button size="sm" variant="outline" onClick={() => setDeciding({ id: h.id, recount: "", note: "" })}>Take over…</Button>
                    </div>
                  )
                ) : h.mineToCancel ? (
                  <div>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide(h, "cancel")}>Cancel handover</Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No handovers recorded yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
