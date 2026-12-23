"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPatch, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BROADCAST_CHANNEL_LABELS, type BroadcastAudience, type BroadcastChannel } from "@/lib/shared/broadcast";
import { BroadcastFields, fromCampaign, toPayload, type FieldsState } from "../broadcast-fields";
import { availableChannels } from "../new-broadcast-form";
import { useConfirm } from "@/components/ds";

type Campaign = { id: string; name: string; templateKey: string; status: string; channels: string[]; audience: BroadcastAudience; data: Record<string, string>; ratePerMinute: number; respectQuietHours: boolean };
type Preview = {
  tenants: number;
  users: number;
  reach: Record<string, { recipients: number; reachable: number }>;
  rendered: Record<string, { subject: string | null; title: string | null; body: string } | null>;
  problems: string[];
  whatsappConfigured: boolean;
  smsConfigured?: boolean;
};

export function BroadcastActions({ campaign, problems, templateChannels, plans, myEmail, canWrite }: { campaign: Campaign; problems: string[]; templateChannels: string[]; plans: { code: string; name: string }[]; myEmail: string; canWrite: boolean }) {
  const router = useRouter();
  const draft = campaign.status === "DRAFT";
  const [name, setName] = useState(campaign.name);
  const [fields, setFields] = useState<FieldsState>(() => fromCampaign(campaign));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [testEmail, setTestEmail] = useState(myEmail);
  const [testPhone, setTestPhone] = useState("");
  const [startAt, setStartAt] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function run<T>(label: string, fn: () => Promise<{ data: T | null; error: { message: string } | null }>, onOk?: (d: T) => void) {
    setBusy(label);
    setNote(null);
    const res = await fn();
    setBusy(null);
    if (res.error) return setNote({ ok: false, text: res.error.message });
    if (res.data !== null && onOk) onOk(res.data);
    router.refresh();
  }

  const save = () => run("save", () => apiPatch(`/api/platform/broadcasts/${campaign.id}`, { name, templateKey: campaign.templateKey, ...toPayload(fields) }), () => setNote({ ok: true, text: "Draft saved." }));
  const dryRun = () => run<Preview>("preview", () => apiPost(`/api/platform/broadcasts/${campaign.id}/preview`, {}), setPreview);
  const test = () =>
    run<{ results: { channel: string; ok: boolean; detail: string }[] }>("test", () => apiPost(`/api/platform/broadcasts/${campaign.id}/test`, { email: testEmail || null, phone: testPhone || null }), (d) =>
      setNote({ ok: d.results.every((r) => r.ok), text: d.results.map((r) => `${BROADCAST_CHANNEL_LABELS[r.channel as BroadcastChannel]}: ${r.detail}`).join(" ") }),
    );
  const schedule = async () => {
    const at = startAt ? new Date(startAt) : null;
    const msg = at ? `Send "${campaign.name}" at ${at.toLocaleString("en-NG")}?` : `Start sending "${campaign.name}" now?`;
    if (!(await confirm({ title: msg, confirmLabel: at ? "Schedule" : "Send now" }))) return;
    void run("schedule", () => apiPost(`/api/platform/broadcasts/${campaign.id}/schedule`, { scheduledAt: at ? at.toISOString() : null }), () => setNote({ ok: true, text: at ? "Scheduled." : "Sending starts within a minute." }));
  };
  const cancel = async () => {
    if (!(await confirm({ title: "Cancel this broadcast?", description: "Messages already sent stay sent; the rest are not sent.", confirmLabel: "Cancel broadcast", cancelLabel: "Keep sending", destructive: true }))) return;
    void run<{ cancelled: number }>("cancel", () => apiPost(`/api/platform/broadcasts/${campaign.id}/cancel`, {}), (d) => setNote({ ok: true, text: `Cancelled. ${d.cancelled} waiting message${d.cancelled === 1 ? "" : "s"} will not be sent.` }));
  };
  const duplicate = () => run<{ campaign: { id: string } }>("duplicate", () => apiPost(`/api/platform/broadcasts/${campaign.id}/duplicate`, {}), (d) => router.push(`/broadcasts/${d.campaign.id}`));

  const available = availableChannels({ key: campaign.templateKey, name: campaign.name, channels: templateChannels });
  const live = campaign.status === "SCHEDULED" || campaign.status === "SENDING";

  return (
    <div className="space-y-6">
      {confirmDialog}
      {draft && problems.length > 0 && (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="font-medium">Not ready to send</p>
          <ul className="mt-1 list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      {draft && canWrite && (
        <Card>
          <CardHeader><CardTitle className="text-base">Draft</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bc-edit-name">Name (staff only)</Label>
              <Input id="bc-edit-name" value={name} minLength={3} maxLength={120} onChange={(e) => setName(e.target.value)} />
            </div>
            <BroadcastFields value={fields} onChange={setFields} plans={plans} available={available} />
            <div><Button variant="outline" disabled={!!busy || !fields.channels.length} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save draft"}</Button></div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">Check before sending</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div><Button variant="outline" disabled={!!busy} onClick={() => void dryRun()}>{busy === "preview" ? "Counting…" : "Dry run: who would get it"}</Button></div>
          {preview && (
            <div className="space-y-3 text-sm">
              <p>{preview.users} people in {preview.tenants} workspace{preview.tenants === 1 ? "" : "s"}.{!preview.whatsappConfigured && campaign.channels.includes("WHATSAPP") ? " WhatsApp is not configured, so WhatsApp messages would be skipped." : ""}{preview.smsConfigured === false && campaign.channels.includes("SMS") ? " SMS is not configured, so SMS messages would be skipped." : ""}</p>
              <ul className="space-y-3">
                {campaign.channels.map((ch) => {
                  const r = preview.reach[ch];
                  const m = preview.rendered[ch];
                  return (
                    <li key={ch} className="rounded-md border p-3">
                      <p className="font-medium">{BROADCAST_CHANNEL_LABELS[ch as BroadcastChannel]}: {r?.reachable ?? 0} of {r?.recipients ?? 0} reachable</p>
                      {m ? (
                        <div className="mt-2 whitespace-pre-wrap text-muted-foreground">
                          {m.subject && <p><span className="font-medium text-foreground">Subject:</span> {m.subject}</p>}
                          {m.title && <p className="font-medium text-foreground">{m.title}</p>}
                          <p>{m.body}</p>
                        </div>
                      ) : (
                        <p className="mt-1 text-destructive">Nothing published for this channel.</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {canWrite && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bc-test-email">Test e-mail to</Label>
                <Input id="bc-test-email" type="email" className="w-64" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} />
              </div>
              {(campaign.channels.includes("WHATSAPP") || campaign.channels.includes("SMS")) && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bc-test-phone">{campaign.channels.includes("WHATSAPP") ? (campaign.channels.includes("SMS") ? "Test WhatsApp and SMS to" : "Test WhatsApp to") : "Test SMS to"}</Label>
                  <Input id="bc-test-phone" type="tel" className="w-48" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="0803 000 0000" />
                </div>
              )}
              <Button variant="outline" disabled={!!busy} onClick={() => void test()}>{busy === "test" ? "Sending…" : "Send test"}</Button>
            </div>
          )}
        </CardContent>
      </Card>

      {canWrite && (
        <Card>
          <CardHeader><CardTitle className="text-base">Send</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            {draft && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bc-start">Start at (empty = now)</Label>
                  <Input id="bc-start" type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
                </div>
                <Button disabled={!!busy || problems.length > 0} onClick={schedule}>{busy === "schedule" ? "Scheduling…" : startAt ? "Schedule" : "Send now"}</Button>
              </>
            )}
            {(draft || live) && <Button variant="destructive" disabled={!!busy} onClick={cancel}>{busy === "cancel" ? "Cancelling…" : "Cancel broadcast"}</Button>}
            {live && <Button variant="outline" disabled={!!busy} onClick={() => router.refresh()}>Refresh numbers</Button>}
            <Button variant="ghost" disabled={!!busy} onClick={() => void duplicate()}>Copy as new draft</Button>
          </CardContent>
        </Card>
      )}

      {note && <p role="status" className={note.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{note.text}</p>}
    </div>
  );
}
