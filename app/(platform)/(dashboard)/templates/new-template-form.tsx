"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CHANNEL_LABELS, TEMPLATE_CHANNELS, type TemplateChannel } from "@/lib/shared/message-template";

/** Variables are typed one per line: `name | description | sample`, with a trailing `*` on the name when required. */
function parseVariableLines(text: string) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [rawName, description = "", sample = ""] = l.split("|").map((p) => p.trim());
      const required = rawName.endsWith("*");
      return { name: rawName.replace(/\*$/, ""), description: description || undefined, sample, required };
    });
}

export function NewTemplateForm() {
  const router = useRouter();
  const [form, setForm] = useState({ key: "", channel: "EMAIL" as TemplateChannel, name: "", description: "", variables: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await apiPost<{ template: { id: string } }>("/api/platform/comms-templates", {
      key: form.key,
      channel: form.channel,
      name: form.name,
      description: form.description || null,
      variables: parseVariableLines(form.variables),
    });
    setBusy(false);
    if (res.error || !res.data) return setError(res.error?.message ?? "Could not add the template.");
    router.push(`/templates/${res.data.template.id}`);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a template</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="tpl-key">Key</Label>
            <Input id="tpl-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="broadcast.price_change" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-channel">Channel</Label>
            <Select value={form.channel} onValueChange={(v) => setForm({ ...form, channel: v as TemplateChannel })}>
              <SelectTrigger id="tpl-channel">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEMPLATE_CHANNELS.map((c) => (
                  <SelectItem key={c} value={c}>{CHANNEL_LABELS[c]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-name">Name</Label>
            <Input id="tpl-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-desc">What it is for</Label>
            <Input id="tpl-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="tpl-vars">Variables, one per line: name | description | sample (add * after the name if every version must use it)</Label>
            <Textarea id="tpl-vars" rows={4} value={form.variables} onChange={(e) => setForm({ ...form, variables: e.target.value })} placeholder={"tenantName | Business name | Kano Fuels Ltd\nlink* | Where to act | https://example.com"} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
          <div className="md:col-span-2">
            <Button type="submit" disabled={busy}>{busy ? "Adding…" : "Add template"}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
