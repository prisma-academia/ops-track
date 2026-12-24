"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiGet } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ds";
import { BROADCAST_CHANNEL_LABELS, type BroadcastChannel } from "@/lib/shared/broadcast";

/**
 * CON-006: the per-recipient log of a broadcast: who got which message on
 * which channel, and why one failed or was skipped. Filters are sent to the
 * server (cursor paging); "Download CSV" exports what the filters show
 * (failures and skips when no status is chosen).
 */

type Row = {
  id: string;
  channel: string;
  status: string;
  attempts: number;
  error: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  updatedAt: string;
  person: { name: string; email: string; phone: string | null } | null;
  workspace: { id: string; name: string; slug: string } | null;
};

const STATUS_OPTIONS = [
  { value: "problems", label: "Failed or skipped" },
  { value: "", label: "Every status" },
  { value: "PENDING", label: "Waiting" },
  { value: "SENT", label: "Sent" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "READ", label: "Read" },
  { value: "FAILED", label: "Failed" },
  { value: "SKIPPED", label: "Skipped" },
  { value: "CANCELLED", label: "Cancelled" },
];

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

function params(status: string, channel: string, q: string) {
  const p = new URLSearchParams();
  if (status === "problems") p.set("only", "problems");
  else if (status) p.set("status", status);
  if (channel) p.set("channel", channel);
  if (q.trim()) p.set("q", q.trim());
  return p;
}

export function MessageLog({ campaignId, channels }: { campaignId: string; channels: string[] }) {
  const [status, setStatus] = useState("problems");
  const [channel, setChannel] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(
    (res: { data: { items: Row[]; nextCursor: string | null } | null; error: { message: string } | null }, append: boolean) => {
      setLoading(false);
      if (res.error || !res.data) return setError(res.error?.message ?? "Couldn't load the messages.");
      const data = res.data;
      setRows((prev) => (append ? [...prev, ...data.items] : data.items));
      setCursor(data.nextCursor);
    },
    [],
  );
  const fetchPage = useCallback(
    (filters: { status: string; channel: string; q: string }, after: string | null) => {
      const p = params(filters.status, filters.channel, filters.q);
      if (after) p.set("cursor", after);
      return apiGet<{ items: Row[]; nextCursor: string | null }>(`/api/platform/broadcasts/${campaignId}/messages?${p}`);
    },
    [campaignId],
  );
  /** Filters change here (not in an effect): the search box applies on submit, the selects at once. */
  async function load(after: string | null, change: Partial<{ status: string; channel: string; q: string }> = {}) {
    setLoading(true);
    setError(null);
    apply(await fetchPage({ status, channel, q, ...change }, after), !!after);
  }

  // First page once, on open.
  useEffect(() => {
    let off = false;
    void fetchPage({ status: "problems", channel: "", q: "" }, null).then((res) => {
      if (!off) apply(res, false);
    });
    return () => {
      off = true;
    };
  }, [fetchPage, apply]);

  const csvHref = `/api/platform/broadcasts/${campaignId}/messages/export?${params(status, channel, q)}`;

  return (
    <section aria-labelledby="bc-log" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id="bc-log" className="text-base font-semibold">Messages, person by person</h2>
        <Button size="sm" variant="outline" asChild>
          <a href={csvHref}>Download CSV</a>
        </Button>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void load(null);
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor="bc-log-status">Status</Label>
          <select id="bc-log-status" className="h-9 rounded-md border bg-background px-2 text-sm" value={status} onChange={(e) => {
              setStatus(e.target.value);
              void load(null, { status: e.target.value });
            }}>
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="bc-log-channel">Channel</Label>
          <select id="bc-log-channel" className="h-9 rounded-md border bg-background px-2 text-sm" value={channel} onChange={(e) => {
              setChannel(e.target.value);
              void load(null, { channel: e.target.value });
            }}>
            <option value="">Every channel</option>
            {channels.map((c) => (
              <option key={c} value={c}>{BROADCAST_CHANNEL_LABELS[c as BroadcastChannel] ?? c}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="bc-log-q">Person or workspace</Label>
          <Input id="bc-log-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, e-mail or workspace" className="w-64" />
        </div>
        <Button type="submit" size="sm" variant="secondary" disabled={loading}>Search</Button>
      </form>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <caption className="sr-only">One row per person and channel.</caption>
          <thead className="bg-muted/50 text-left">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Person</th>
              <th scope="col" className="px-3 py-2 font-medium">Workspace</th>
              <th scope="col" className="px-3 py-2 font-medium">Channel</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Reason</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Tries</th>
              <th scope="col" className="px-3 py-2 font-medium">Last change</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && !loading ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">No messages match these filters.</td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="px-3 py-2">
                  <div className="font-medium">{r.person?.name ?? "Unknown person"}</div>
                  <div className="text-xs text-muted-foreground">{r.channel === "WHATSAPP" || r.channel === "SMS" ? (r.person?.phone ?? "No phone") : (r.person?.email ?? "")}</div>
                </td>
                <td className="px-3 py-2">{r.workspace ? <a className="underline-offset-2 hover:underline" href={`/tenants/${r.workspace.id}`}>{r.workspace.name}</a> : "—"}</td>
                <td className="px-3 py-2">{BROADCAST_CHANNEL_LABELS[r.channel as BroadcastChannel] ?? r.channel}</td>
                <td className="px-3 py-2"><StatusBadge status={r.status} /></td>
                <td className="px-3 py-2 text-xs">{r.error ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.attempts}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{when(r.readAt ?? r.deliveredAt ?? r.sentAt ?? r.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cursor ? (
        <Button size="sm" variant="outline" onClick={() => void load(cursor)} disabled={loading}>
          {loading ? "Loading…" : "Show more"}
        </Button>
      ) : null}
    </section>
  );
}

/**
 * CON-006: while a broadcast is scheduled or sending, re-read the page every
 * 15 seconds so the numbers move on their own. Stops when the tab is hidden.
 */
export function LiveRefresh({ active, seconds = 15 }: { active: boolean; seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => window.clearInterval(id);
  }, [active, seconds, router]);
  if (!active) return null;
  return <p className="text-xs text-muted-foreground" role="status">Numbers update every {seconds} seconds while this broadcast is sending.</p>;
}
