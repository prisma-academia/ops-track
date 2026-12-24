"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPatch, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type Item = {
  id: string;
  title: string;
  body: string;
  tone: "INFO" | "WARNING" | "CRITICAL";
  placement: "BANNER" | "CHANGELOG";
  audience: Record<string, unknown>;
  linkUrl: string | null;
  startsAt: string;
  endsAt: string | null;
  dismissible: boolean;
  dismissals: number;
  createdBy: string;
  state: string;
};
const STATUSES = ["TRIALING", "TRIAL_EXPIRED", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"];
const toLocal = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "no end");

function describe(a: Record<string, unknown>) {
  const parts: string[] = [];
  const list = (k: string) => (Array.isArray(a[k]) && (a[k] as unknown[]).length ? (a[k] as string[]) : null);
  if (list("planCodes")) parts.push(`plans ${list("planCodes")!.join(", ")}`);
  if (list("subscriptionStatuses")) parts.push(list("subscriptionStatuses")!.join("/").toLowerCase());
  if (list("modules")) parts.push(list("modules")!.join(" + ").toLowerCase());
  if (list("tenantIds")) parts.push(`${list("tenantIds")!.length} tenant(s)`);
  if (a.ownersOnly) parts.push("owners only");
  return parts.length ? parts.join(" · ") : "everyone";
}

export function AnnouncementsManager({ items, plans, canWrite }: { items: Item[]; plans: { code: string; name: string }[]; canWrite: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState({
    title: "",
    body: "",
    tone: "INFO" as Item["tone"],
    placement: "BANNER" as Item["placement"],
    linkUrl: "",
    linkLabel: "",
    dismissible: true,
    startsAt: toLocal(new Date()),
    endsAt: "",
    planCodes: [] as string[],
    statuses: [] as string[],
    modules: [] as string[],
    tenantIds: "",
    ownersOnly: false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const toggle = (key: "planCodes" | "statuses" | "modules", v: string, on: boolean) =>
    setForm((f) => ({ ...f, [key]: on ? [...f[key], v] : f[key].filter((x) => x !== v) }));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const tenantIds = form.tenantIds.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const res = await apiPost("/api/platform/announcements", {
      title: form.title,
      body: form.body,
      tone: form.tone,
      placement: form.placement,
      linkUrl: form.linkUrl || null,
      linkLabel: form.linkLabel || null,
      dismissible: form.dismissible,
      startsAt: new Date(form.startsAt).toISOString(),
      endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      audience: {
        ...(form.planCodes.length ? { planCodes: form.planCodes } : {}),
        ...(form.statuses.length ? { subscriptionStatuses: form.statuses } : {}),
        ...(form.modules.length ? { modules: form.modules } : {}),
        ...(tenantIds.length ? { tenantIds } : {}),
        ...(form.ownersOnly ? { ownersOnly: true } : {}),
      },
    });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setMessage({ ok: true, text: "Announcement saved." });
    setForm((f) => ({ ...f, title: "", body: "", linkUrl: "", linkLabel: "" }));
    router.refresh();
  }

  async function act(id: string, action: "end-now" | "archive") {
    const res = await apiPatch(`/api/platform/announcements/${id}`, { action });
    if (res.error) setMessage({ ok: false, text: res.error.message });
    router.refresh();
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_26rem]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">All announcements</CardTitle>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {a.title} <span className="ml-1 text-xs font-normal text-muted-foreground">{a.placement === "CHANGELOG" ? "what's new" : a.tone.toLowerCase()} · {a.state}</span>
                    </p>
                    <p className="text-muted-foreground">{a.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {when(a.startsAt)} → {when(a.endsAt)} · to {describe(a.audience)} · {a.dismissals} dismissed · by {a.createdBy}
                    </p>
                  </div>
                  {canWrite && a.state !== "Archived" ? (
                    <div className="flex gap-1">
                      {a.state === "Live" || a.state === "Scheduled" ? <Button size="sm" variant="outline" onClick={() => void act(a.id, "end-now")}>End now</Button> : null}
                      <Button size="sm" variant="ghost" onClick={() => void act(a.id, "archive")}>Archive</Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {canWrite ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New announcement</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={create} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <Label htmlFor="ann-title">Title</Label>
                <Input id="ann-title" required minLength={3} maxLength={120} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="ann-body">Message</Label>
                <Textarea id="ann-body" required minLength={3} maxLength={1000} rows={3} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="ann-placement">Show as</Label>
                <Select value={form.placement} onValueChange={(v) => setForm((f) => ({ ...f, placement: v as Item["placement"] }))}>
                  <SelectTrigger id="ann-placement" className="w-56"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BANNER">Banner at the top of pages</SelectItem>
                    <SelectItem value="CHANGELOG">Entry in What&apos;s new</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ann-tone">Tone</Label>
                  <Select value={form.tone} onValueChange={(v) => setForm((f) => ({ ...f, tone: v as Item["tone"] }))}>
                    <SelectTrigger id="ann-tone" className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="INFO">Info</SelectItem>
                      <SelectItem value="WARNING">Warning</SelectItem>
                      <SelectItem value="CRITICAL">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 self-end pb-2">
                  <Switch id="ann-dismiss" checked={form.dismissible} onCheckedChange={(v) => setForm((f) => ({ ...f, dismissible: v }))} />
                  <Label htmlFor="ann-dismiss">Can be dismissed</Label>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ann-start">Starts</Label>
                  <Input id="ann-start" type="datetime-local" required value={form.startsAt} onChange={(e) => setForm((f) => ({ ...f, startsAt: e.target.value }))} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ann-end">Ends (optional)</Label>
                  <Input id="ann-end" type="datetime-local" value={form.endsAt} onChange={(e) => setForm((f) => ({ ...f, endsAt: e.target.value }))} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ann-link">Link (optional)</Label>
                  <Input id="ann-link" placeholder="/admin/workspace/billing" value={form.linkUrl} onChange={(e) => setForm((f) => ({ ...f, linkUrl: e.target.value }))} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ann-link-label">Link text</Label>
                  <Input id="ann-link-label" maxLength={40} value={form.linkLabel} onChange={(e) => setForm((f) => ({ ...f, linkLabel: e.target.value }))} />
                </div>
              </div>

              <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-medium">Audience (empty = everyone)</legend>
                <p className="text-xs text-muted-foreground">Plans</p>
                <div className="flex flex-wrap gap-3">
                  {plans.map((p) => (
                    <label key={p.code} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={form.planCodes.includes(p.code)} onCheckedChange={(v) => toggle("planCodes", p.code, !!v)} />
                      {p.name}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">Subscription status</p>
                <div className="flex flex-wrap gap-3">
                  {STATUSES.map((s) => (
                    <label key={s} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={form.statuses.includes(s)} onCheckedChange={(v) => toggle("statuses", s, !!v)} />
                      {s.toLowerCase().replaceAll("_", " ")}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">Modules</p>
                <div className="flex gap-3">
                  {["STATION", "FLEET"].map((m) => (
                    <label key={m} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={form.modules.includes(m)} onCheckedChange={(v) => toggle("modules", m, !!v)} />
                      {m === "STATION" ? "Stations" : "Fleet"}
                    </label>
                  ))}
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ann-tenants" className="text-xs text-muted-foreground">Specific tenant IDs (comma separated)</Label>
                  <Input id="ann-tenants" value={form.tenantIds} onChange={(e) => setForm((f) => ({ ...f, tenantIds: e.target.value }))} />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={form.ownersOnly} onCheckedChange={(v) => setForm((f) => ({ ...f, ownersOnly: !!v }))} />
                  Workspace owners only
                </label>
              </fieldset>

              <Button type="submit" disabled={busy}>Save announcement</Button>
              {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
