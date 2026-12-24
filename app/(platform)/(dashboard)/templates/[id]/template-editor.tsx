"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost, apiPut } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  BASE_LOCALE,
  CHANNEL_LABELS,
  LOCALE_LABELS,
  TEMPLATE_LOCALES,
  fieldsFor,
  hasErrors,
  previewTemplate,
  sampleData,
  type TemplateChannel,
  type TemplateLocale,
  type TemplateVariable,
} from "@/lib/shared/message-template";
import { diffLines, hasChanges, type DiffOp } from "@/lib/shared/text-diff";

type Version = { id: string; locale: string; version: number; status: "DRAFT" | "PUBLISHED" | "RETIRED"; subject: string | null; title: string | null; body: string; note: string | null; publishedAt: string | null; updatedAt: string };
type Template = { id: string; key: string; channel: TemplateChannel; name: string; description: string | null; isSystem: boolean; variables: TemplateVariable[] };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const STATUS_LABEL = { DRAFT: "Draft", PUBLISHED: "Live", RETIRED: "Earlier" } as const;
const FIELD_LABEL = { subject: "Subject", title: "Heading", body: "Message" } as const;
type Words = { subject: string | null; title: string | null; body: string };

/** CON-007: what changed between two versions, field by field (removed lines struck through, added lines in green). */
function VersionDiff({ fields, before, after, beforeLabel, afterLabel, onClose }: { fields: Array<keyof typeof FIELD_LABEL>; before: Words; after: Words; beforeLabel: string; afterLabel: string; onClose: () => void }) {
  const parts = fields.map((f) => ({ field: f, ops: diffLines(before[f], after[f]) }));
  const changed = parts.some((p) => hasChanges(p.ops));
  const line = (o: DiffOp, n: number) => (
    <div
      key={n}
      className={
        o.kind === "added"
          ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
          : o.kind === "removed"
            ? "bg-destructive/10 text-destructive line-through decoration-destructive/40"
            : "text-muted-foreground"
      }
    >
      <span aria-hidden className="mr-2 inline-block w-3 select-none">{o.kind === "added" ? "+" : o.kind === "removed" ? "-" : " "}</span>
      <span className="sr-only">{o.kind === "added" ? "Added: " : o.kind === "removed" ? "Removed: " : ""}</span>
      {o.text || "\u00a0"}
    </div>
  );
  return (
    <div className="mt-4 space-y-3 rounded-md border p-3" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          Changes from {beforeLabel} to {afterLabel}
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {!changed ? (
        <p className="text-sm text-muted-foreground">The words are the same.</p>
      ) : (
        parts.map((p) =>
          p.ops.length === 0 ? null : (
            <div key={p.field} className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">
                {FIELD_LABEL[p.field]}
                {hasChanges(p.ops) ? "" : " (no change)"}
              </p>
              <div className="whitespace-pre-wrap rounded bg-muted/30 p-2 font-mono text-xs">{p.ops.map(line)}</div>
            </div>
          ),
        )
      )}
    </div>
  );
}

export function TemplateEditor({ template, versions, canWrite }: { template: Template; versions: Version[]; canWrite: boolean }) {
  const router = useRouter();
  const [locale, setLocale] = useState<TemplateLocale>(BASE_LOCALE);
  const forLocale = useMemo(() => versions.filter((v) => v.locale === locale), [versions, locale]);
  const live = forLocale.find((v) => v.status === "PUBLISHED") ?? null;
  const draft = forLocale.find((v) => v.status === "DRAFT") ?? null;
  // A new language starts from the English words, ready to translate.
  const english = versions.find((v) => v.locale === BASE_LOCALE && v.status === "DRAFT") ?? versions.find((v) => v.locale === BASE_LOCALE && v.status === "PUBLISHED");
  const start = draft ?? live ?? english ?? null;

  const [content, setContent] = useState({ subject: start?.subject ?? "", title: start?.title ?? "", body: start?.body ?? "", note: draft?.note ?? "" });
  const [samples, setSamples] = useState<Record<string, string>>(() => sampleData(template.variables));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // CON-007: the version being compared (with the live one, or with the editor when it is the live one).
  const [compareId, setCompareId] = useState<string | null>(null);

  const fields = fieldsFor(template.channel);
  const { rendered, issues } = previewTemplate(template.channel, template.variables, content, samples);
  const blocking = hasErrors(issues);
  const dirty = !draft || draft.subject !== (content.subject || null) || draft.title !== (content.title || null) || draft.body !== content.body || (draft.note ?? "") !== content.note;

  function switchLocale(l: TemplateLocale) {
    setLocale(l);
    const vs = versions.filter((v) => v.locale === l);
    const s = vs.find((v) => v.status === "DRAFT") ?? vs.find((v) => v.status === "PUBLISHED") ?? english ?? null;
    setContent({ subject: s?.subject ?? "", title: s?.title ?? "", body: s?.body ?? "", note: vs.find((v) => v.status === "DRAFT")?.note ?? "" });
    setMessage(null);
    setCompareId(null);
  }

  async function run<T>(label: string, fn: () => Promise<{ data: T | null; error: { message: string } | null }>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await fn();
    setBusy(false);
    if (res.error) {
      setMessage({ ok: false, text: res.error.message || `Could not ${label}.` });
      return null;
    }
    setMessage({ ok: true, text: done });
    router.refresh();
    return res.data;
  }

  const saveDraft = () =>
    run<{ draft: Version }>("save", () => apiPut(`/api/platform/comms-templates/${template.id}/draft`, { locale, subject: content.subject || null, title: content.title || null, body: content.body, note: content.note || null }), "Draft saved.");

  async function publishDraft() {
    const saved = dirty ? await saveDraft() : { draft: draft! };
    if (!saved) return;
    await run("publish", () => apiPost(`/api/platform/comms-templates/${template.id}/versions/${saved.draft.id}/publish`, {}), `Published. New ${LOCALE_LABELS[locale]} messages use v${saved.draft.version}.`);
  }

  const publishVersion = (v: Version) => run("publish", () => apiPost(`/api/platform/comms-templates/${template.id}/versions/${v.id}/publish`, {}), `v${v.version} is live again.`);
  const rollback = () => run("roll back", () => apiPost(`/api/platform/comms-templates/${template.id}/rollback`, { locale }), "Rolled back to the previous version.");
  const unpublish = () => run("unpublish", () => apiPost(`/api/platform/comms-templates/${template.id}/unpublish`, { locale }), locale === BASE_LOCALE ? "Unpublished: customers get the built-in text again." : "Unpublished: this language falls back to English.");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge variant="outline">{CHANNEL_LABELS[template.channel]}</Badge>
        <span className="font-mono text-xs">{template.key}</span>
        {template.isSystem && <Badge variant="secondary">Built in</Badge>}
        {template.description && <span>{template.description}</span>}
      </div>

      <div role="tablist" aria-label="Language" className="flex flex-wrap gap-2">
        {TEMPLATE_LOCALES.map((l) => {
          const liveV = versions.find((v) => v.locale === l && v.status === "PUBLISHED");
          return (
            <Button key={l} role="tab" aria-selected={l === locale} variant={l === locale ? "default" : "outline"} size="sm" onClick={() => switchLocale(l)}>
              {LOCALE_LABELS[l]}
              <span className="ml-1 text-xs opacity-80">{liveV ? `live v${liveV.version}` : l === BASE_LOCALE ? "built-in text" : "uses English"}</span>
            </Button>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{draft ? `Draft v${draft.version}` : live ? `New draft (live is v${live.version})` : "New draft"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {fields.includes("subject") && (
              <div className="space-y-1.5">
                <Label htmlFor="tpl-subject">Subject</Label>
                <Input id="tpl-subject" value={content.subject} disabled={!canWrite} onChange={(e) => setContent({ ...content, subject: e.target.value })} />
              </div>
            )}
            {fields.includes("title") && (
              <div className="space-y-1.5">
                <Label htmlFor="tpl-title">Heading</Label>
                <Input id="tpl-title" value={content.title} disabled={!canWrite} onChange={(e) => setContent({ ...content, title: e.target.value })} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="tpl-body">Message</Label>
              <Textarea id="tpl-body" rows={8} value={content.body} disabled={!canWrite} onChange={(e) => setContent({ ...content, body: e.target.value })} />
              <p className="text-xs text-muted-foreground">Use {"{{name}}"} for a value. Each new line starts a new paragraph in e-mails.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-note">Note for the history (optional)</Label>
              <Input id="tpl-note" value={content.note} disabled={!canWrite} onChange={(e) => setContent({ ...content, note: e.target.value })} placeholder="What changed and why" />
            </div>

            <div aria-live="polite" className="space-y-1">
              {issues.length === 0 ? (
                <p className="text-sm text-muted-foreground">No problems found.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {issues.map((i, n) => (
                    <li key={n} className={i.level === "error" ? "text-destructive" : "text-muted-foreground"}>
                      <span className="font-medium">{i.level === "error" ? "Error" : "Note"}:</span> {i.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {canWrite && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={busy || !dirty || !content.body.trim()} onClick={saveDraft}>Save draft</Button>
                <Button type="button" disabled={busy || blocking || !content.body.trim()} onClick={publishDraft}>Publish {LOCALE_LABELS[locale]}</Button>
                {live && <Button type="button" variant="outline" disabled={busy} onClick={rollback}>Roll back</Button>}
                {live && <Button type="button" variant="ghost" disabled={busy} onClick={unpublish}>Unpublish</Button>}
              </div>
            )}
            {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm text-emerald-700 dark:text-emerald-400" : "text-sm text-destructive"}>{message.text}</p>}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Preview with sample values</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {rendered.subject !== null && <p><span className="text-muted-foreground">Subject:</span> <span className="font-medium">{rendered.subject}</span></p>}
              {rendered.title !== null && <p className="text-base font-semibold">{rendered.title}</p>}
              <div className="whitespace-pre-wrap rounded-md bg-muted/50 p-3">{rendered.body || <span className="text-muted-foreground">Nothing yet.</span>}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Variables</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {template.variables.length === 0 && <p className="text-sm text-muted-foreground">This template has no variables.</p>}
              {template.variables.map((v) => (
                <div key={v.name} className="grid gap-1 sm:grid-cols-[10rem_1fr] sm:items-center">
                  <Label htmlFor={`sample-${v.name}`} className="font-mono text-xs">
                    {`{{${v.name}}}`}{v.required ? " (required)" : ""}
                  </Label>
                  <Input id={`sample-${v.name}`} value={samples[v.name] ?? ""} onChange={(e) => setSamples({ ...samples, [v.name]: e.target.value })} aria-describedby={`desc-${v.name}`} />
                  {v.description && <p id={`desc-${v.name}`} className="text-xs text-muted-foreground sm:col-start-2">{v.description}</p>}
                </div>
              ))}
              {template.isSystem && <p className="text-xs text-muted-foreground">Built-in templates get these values from the code that sends them, so the list cannot be changed here.</p>}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{LOCALE_LABELS[locale]} history</CardTitle>
        </CardHeader>
        <CardContent>
          {forLocale.length === 0 ? (
            <p className="text-sm text-muted-foreground">No versions in this language yet.</p>
          ) : (
            <ul className="divide-y">
              {forLocale.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <span className="font-medium">v{v.version}</span>
                  <Badge variant={v.status === "PUBLISHED" ? "default" : "outline"}>{STATUS_LABEL[v.status]}</Badge>
                  <span className="text-muted-foreground">{v.publishedAt ? `last published ${when(v.publishedAt)}` : `saved ${when(v.updatedAt)}`}</span>
                  {v.note && <span className="text-muted-foreground">· {v.note}</span>}
                  <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-pressed={compareId === v.id} onClick={() => setCompareId(compareId === v.id ? null : v.id)}>
                    {v.status === "PUBLISHED" || !live ? "Compare with editor" : `Compare with live v${live.version}`}
                  </Button>
                  {canWrite && v.status === "RETIRED" && (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => publishVersion(v)}>Publish this version</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(() => {
            const v = forLocale.find((x) => x.id === compareId);
            if (!v) return null;
            const editor: Words = { subject: content.subject || null, title: content.title || null, body: content.body };
            if (v.status === "PUBLISHED" || !live) {
              return <VersionDiff fields={fields} before={v} after={editor} beforeLabel={`v${v.version}`} afterLabel="the editor" onClose={() => setCompareId(null)} />;
            }
            // Older version first, so "added" reads as what the newer one brought.
            const older = v.version < live.version;
            return (
              <VersionDiff
                fields={fields}
                before={older ? v : live}
                after={older ? live : v}
                beforeLabel={older ? `v${v.version}` : `live v${live.version}`}
                afterLabel={older ? `live v${live.version}` : `v${v.version}`}
                onClose={() => setCompareId(null)}
              />
            );
          })()}
        </CardContent>
      </Card>
    </div>
  );
}
