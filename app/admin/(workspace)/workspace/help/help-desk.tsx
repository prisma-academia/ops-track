"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** CON-009: the in-app Help page: open a support ticket, read replies, answer, rate. */

type Ticket = { id: string; number: number; subject: string; status: string; priority: string; requesterName: string | null; lastMessageAt: string };
type Detail = {
  id: string;
  number: number;
  subject: string;
  status: string;
  canReply: boolean;
  canRate: boolean;
  csat: { score: number; comment: string | null } | null;
  messages: Array<{ id: string; from: string; mine: boolean; body: string; at: string }>;
};

const STATUS_LABEL: Record<string, string> = { OPEN: "with support", PENDING: "waiting for you", ON_HOLD: "on hold", RESOLVED: "resolved", CLOSED: "closed" };
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

function TicketThread({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [t, setT] = useState<Detail | null>(null);
  const [reply, setReply] = useState("");
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await apiGet<Detail>(`/api/tenant/support/tickets/${id}`);
    if (r.error) return void toast.error(r.error.message);
    setT(r.data);
  }, [id]);

  useEffect(() => {
    let alive = true;
    apiGet<Detail>(`/api/tenant/support/tickets/${id}`).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setT(r.data);
    });
    return () => {
      alive = false;
    };
  }, [id]);

  async function send() {
    if (!reply.trim()) return;
    setBusy(true);
    const r = await apiPost(`/api/tenant/support/tickets/${id}/messages`, { body: reply });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    setReply("");
    await load();
    onChanged();
  }

  async function rate() {
    if (!score) return toast.error("Pick a score from 1 to 5.");
    const r = await apiPost(`/api/tenant/support/tickets/${id}/rating`, { score, comment: comment.trim() || undefined });
    if (r.error) return void toast.error(r.error.message);
    toast.success("Thanks for the feedback.");
    await load();
  }

  if (!t) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          #{t.number} {t.subject}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Badge variant="outline">{STATUS_LABEL[t.status] ?? t.status.toLowerCase()}</Badge>
        <ol className="space-y-3">
          {t.messages.map((m) => (
            <li key={m.id} className={`rounded-md border p-3 text-sm ${m.mine ? "" : "bg-muted/40"}`}>
              <p className="mb-1 text-xs text-muted-foreground">
                {m.from} · {new Date(m.at).toLocaleString()}
              </p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
        {t.canReply && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <Label htmlFor="help-reply">Your reply</Label>
            <Textarea id="help-reply" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} />
            <Button type="submit" disabled={busy || !reply.trim()}>
              Send
            </Button>
          </form>
        )}
        {t.canRate && (
          <form
            className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void rate();
            }}
          >
            <div className="grid gap-1">
              <Label htmlFor="help-score">How did we do?</Label>
              <select id="help-score" className={selectCls} value={score} onChange={(e) => setScore(Number(e.target.value))}>
                <option value={0}>Choose…</option>
                <option value={5}>5 — excellent</option>
                <option value={4}>4 — good</option>
                <option value={3}>3 — okay</option>
                <option value={2}>2 — poor</option>
                <option value={1}>1 — very poor</option>
              </select>
            </div>
            <Input aria-label="Comment" className="max-w-sm" placeholder="Anything to add? (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
            <Button type="submit" variant="outline">
              Rate
            </Button>
          </form>
        )}
        {t.csat && <p className="text-sm text-muted-foreground">You rated this {t.csat.score}/5.</p>}
      </CardContent>
    </Card>
  );
}

export function HelpDesk() {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await apiGet<{ tickets: Ticket[] }>("/api/tenant/support/tickets");
    if (r.error) return void toast.error(r.error.message);
    setTickets(r.data?.tickets ?? []);
  }, []);

  useEffect(() => {
    let alive = true;
    apiGet<{ tickets: Ticket[] }>("/api/tenant/support/tickets").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setTickets(r.data?.tickets ?? []);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function submit() {
    setBusy(true);
    const r = await apiPost<{ ticket: { id: string; number: number } }>("/api/tenant/support/tickets", { subject, body, priority });
    setBusy(false);
    if (r.error || !r.data) return void toast.error(r.error?.message ?? "Could not send your request.");
    toast.success(`Request #${r.data.ticket.number} sent. We'll answer here and by e-mail.`);
    setSubject("");
    setBody("");
    setOpen(r.data.ticket.id);
    await load();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Ask for help</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <div className="grid gap-1">
                <Label htmlFor="help-subject">Subject</Label>
                <Input id="help-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Can't approve yesterday's station day" />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="help-body">What happened?</Label>
                <Textarea id="help-body" rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What you were doing, what you expected and what you saw." />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="help-priority">How urgent?</Label>
                <select id="help-priority" className={selectCls} value={priority} onChange={(e) => setPriority(e.target.value)}>
                  <option value="LOW">Whenever you can</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">It is stopping our work</option>
                </select>
              </div>
              <Button type="submit" disabled={busy || subject.trim().length < 3 || !body.trim()}>
                Send to support
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Your requests</CardTitle>
          </CardHeader>
          <CardContent>
            {!tickets ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : tickets.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing yet.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {tickets.map((t) => (
                  <li key={t.id}>
                    <button type="button" className={`w-full p-3 text-left text-sm hover:bg-muted/50 ${open === t.id ? "bg-muted" : ""}`} aria-current={open === t.id} onClick={() => setOpen(t.id)}>
                      <span className="font-mono text-xs text-muted-foreground">#{t.number}</span> <span className="font-medium">{t.subject}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {STATUS_LABEL[t.status] ?? t.status.toLowerCase()} · {t.requesterName ?? ""} · {new Date(t.lastMessageAt).toLocaleString()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      {open ? <TicketThread key={open} id={open} onChanged={() => void load()} /> : <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Pick a request to see the conversation.</p>}
    </div>
  );
}
