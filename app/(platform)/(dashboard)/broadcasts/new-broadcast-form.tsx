"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BROADCAST_CHANNELS, TEMPLATE_CHANNEL_FOR, type BroadcastChannel } from "@/lib/shared/broadcast";
import { BroadcastFields, emptyFields, toPayload, type FieldsState } from "./broadcast-fields";

type TemplateKey = { key: string; name: string; channels: string[] };

/** A new broadcast starts as a draft; it is checked, previewed and test-sent on its own page before it is scheduled. */
export function NewBroadcastForm({ templates, plans }: { templates: TemplateKey[]; plans: { code: string; name: string }[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [templateKey, setTemplateKey] = useState(templates[0]?.key ?? "");
  const [fields, setFields] = useState<FieldsState>(() => emptyFields(defaultChannels(templates[0])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pickTemplate(key: string) {
    setTemplateKey(key);
    setFields((f) => ({ ...f, channels: defaultChannels(templates.find((t) => t.key === key)) }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await apiPost<{ campaign: { id: string } }>("/api/platform/broadcasts", { name, templateKey, ...toPayload(fields) });
    setBusy(false);
    if (res.error || !res.data) return setError(res.error?.message ?? "Could not save the broadcast.");
    router.push(`/broadcasts/${res.data.campaign.id}`);
  }

  if (!templates.length) {
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">New broadcast</CardTitle></CardHeader>
        <CardContent className="text-sm text-muted-foreground">Add a message template first (for example key <span className="font-mono">broadcast.price_update</span> for e-mail, WhatsApp and in-app), publish its English version, then come back.</CardContent>
      </Card>
    );
  }

  const current = templates.find((t) => t.key === templateKey);
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">New broadcast</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bc-name">Name (staff only)</Label>
              <Input id="bc-name" required minLength={3} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="January price update" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bc-template">Template</Label>
              <Select value={templateKey} onValueChange={pickTemplate}>
                <SelectTrigger id="bc-template"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {templates.map((t) => (
                    <SelectItem key={t.key} value={t.key}>{t.name} ({t.key})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <BroadcastFields value={fields} onChange={setFields} plans={plans} available={availableChannels(current)} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div><Button type="submit" disabled={busy || !name || !fields.channels.length}>{busy ? "Saving…" : "Save draft"}</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

/** Channels the template key has a template for (push rides on the in-app one). */
export function availableChannels(t: TemplateKey | undefined): BroadcastChannel[] {
  if (!t) return [];
  return BROADCAST_CHANNELS.filter((c) => t.channels.includes(TEMPLATE_CHANNEL_FOR[c]));
}
const defaultChannels = (t: TemplateKey | undefined) => availableChannels(t).filter((c) => c !== "PUSH");
