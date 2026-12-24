"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost, apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LEGAL_DOC_LABELS, LEGAL_DOCS, MFA_POLICIES, MFA_POLICY_LABELS, type ConsoleSecurity, type LegalDoc, type MfaPolicy } from "@/lib/platform/console-settings-shared";
import type { StaffSessionRow } from "@/lib/platform/staff-sessions-shared";

function useSubmit() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  async function run(call: () => Promise<{ error: { message: string } | null }>, done: string) {
    setPending(true);
    setError(null);
    setInfo(null);
    const res = await call();
    setPending(false);
    if (res.error) return setError(res.error.message);
    setInfo(done);
    router.refresh();
  }
  return { pending, error, info, run };
}

/** CON-001: two-step policy and IP allowlist. Owners edit; others see the current values. */
export function SecurityForm({ initial, canEdit, currentIp }: { initial: ConsoleSecurity; canEdit: boolean; currentIp: string | null }) {
  const [policy, setPolicy] = useState<MfaPolicy>(initial.mfaPolicy);
  const [list, setList] = useState(initial.ipAllowlist.join("\n"));
  const { pending, error, info, run } = useSubmit();
  const entries = list.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(() => apiPut("/api/platform/settings/security", { mfaPolicy: policy, ipAllowlist: entries }), "Security settings saved.");
  }

  return (
    <form onSubmit={save} className="flex max-w-xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor="mfa-policy">Two-step sign-in</Label>
        <Select value={policy} onValueChange={(v) => setPolicy(v as MfaPolicy)} disabled={!canEdit}>
          <SelectTrigger id="mfa-policy" className="w-80"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MFA_POLICIES.map((p) => <SelectItem key={p} value={p}>{MFA_POLICY_LABELS[p]}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Staff it applies to who haven&apos;t set it up can only open My security until they do. Turn it on for your own account first.</p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="ip-allowlist">IP allowlist (optional)</Label>
        <Textarea id="ip-allowlist" rows={4} value={list} onChange={(e) => setList(e.target.value)} disabled={!canEdit} placeholder={"203.0.113.10\n203.0.113.0/24"} className="font-mono text-sm" />
        <p className="text-xs text-muted-foreground">
          One address or range per line. Leave empty to allow any network. Your current address is{" "}
          <span className="font-mono">{currentIp ?? "unknown"}</span>; it must be in the list. If you get locked out, set
          CONSOLE_IP_ALLOWLIST_OFF=true on the server and restart.
        </p>
      </div>
      {canEdit ? (
        <div>
          <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save security settings"}</Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Only an owner can change these.</p>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {info ? <p role="status" className="text-sm text-emerald-700">{info}</p> : null}
    </form>
  );
}

/** CON-014: publish a new version of a legal document. */
export function LegalVersionForm() {
  const [document, setDocument] = useState<LegalDoc>("terms");
  const [version, setVersion] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [url, setUrl] = useState("");
  const { pending, error, info, run } = useSubmit();

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(
      () => apiPost("/api/platform/settings/legal", { document, version, effectiveFrom, ...(url.trim() ? { url: url.trim() } : {}) }),
      `${LEGAL_DOC_LABELS[document]} version ${version} published.`,
    ).then(() => setVersion(""));
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="legal-doc">Document</Label>
        <Select value={document} onValueChange={(v) => setDocument(v as LegalDoc)}>
          <SelectTrigger id="legal-doc" className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            {LEGAL_DOCS.map((d) => <SelectItem key={d} value={d}>{LEGAL_DOC_LABELS[d]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="legal-version">Version</Label>
        <Input id="legal-version" required maxLength={20} value={version} onChange={(e) => setVersion(e.target.value)} placeholder="2027-01" className="w-32" />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="legal-from">In effect from</Label>
        <Input id="legal-from" type="date" required value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="w-44" />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="legal-url">Link (optional)</Label>
        <Input id="legal-url" type="url" maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className="w-64" />
      </div>
      <Button type="submit" size="sm" disabled={pending || !version.trim()}>{pending ? "Publishing…" : "Publish version"}</Button>
      {error ? <p role="alert" className="basis-full text-sm text-destructive">{error}</p> : null}
      {info ? <p role="status" className="basis-full text-sm text-emerald-700">{info}</p> : null}
    </form>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");

/** CON-001: live console sessions; staff with users:write can sign one out (fresh two-step check). */
export function StaffSessionsTable({ sessions, canRevoke }: { sessions: StaffSessionRow[]; canRevoke: boolean }) {
  const { pending, error, info, run } = useSubmit();
  const [busy, setBusy] = useState<string | null>(null);

  function revoke(s: StaffSessionRow) {
    if (!window.confirm(`Sign ${s.name} out of this session (${s.device})?`)) return;
    setBusy(s.handle);
    void run(() => apiPost("/api/platform/sessions/revoke", { handle: s.handle }), "Session signed out.").finally(() => setBusy(null));
  }

  if (sessions.length === 0) return <p className="text-sm text-muted-foreground">No live sessions.</p>;
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-2 pr-4 font-medium">Staff</th>
              <th className="py-2 pr-4 font-medium">Device</th>
              <th className="py-2 pr-4 font-medium">Address</th>
              <th className="py-2 pr-4 font-medium">Signed in</th>
              <th className="py-2 pr-4 font-medium">Last seen</th>
              <th className="py-2 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.handle} className="border-t border-border">
                <td className="py-2 pr-4">
                  <div>{s.name}{s.isOwner ? <span className="ml-1 text-xs text-muted-foreground">(owner)</span> : null}</div>
                  {s.email ? <div className="text-xs text-muted-foreground">{s.email}</div> : null}
                </td>
                <td className="py-2 pr-4">{s.device}{s.twoStep ? <div className="text-xs text-muted-foreground">Two-step checked</div> : null}</td>
                <td className="py-2 pr-4 font-mono text-xs">{s.ip ?? "—"}</td>
                <td className="py-2 pr-4 text-xs">{when(s.issuedAt)}</td>
                <td className="py-2 pr-4 text-xs">{when(s.lastSeenAt)}</td>
                <td className="py-2 text-right">
                  {s.current ? (
                    <span className="text-xs text-muted-foreground">This session</span>
                  ) : canRevoke ? (
                    <Button type="button" size="sm" variant="outline" disabled={pending && busy === s.handle} onClick={() => revoke(s)}>
                      {pending && busy === s.handle ? "Signing out…" : "Sign out"}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {info ? <p role="status" className="text-sm text-emerald-700">{info}</p> : null}
    </div>
  );
}
