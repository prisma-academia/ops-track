"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { TransporterMemberView } from "@/lib/fleet/transporter-portal/members";

type Role = TransporterMemberView["role"];
const ROLES: { value: Role; label: string; help: string }[] = [
  { value: "ADMIN", label: "Admin", help: "Everything, including inviting colleagues." },
  { value: "OPERATIONS", label: "Operations", help: "Accepts or declines trip offers; sees trips, trucks and drivers." },
  { value: "FINANCE", label: "Finance", help: "Disputes settlements; sees statements." },
  { value: "VIEWER", label: "Viewer", help: "Sees everything, changes nothing." },
];
const STATUS_LABEL: Record<TransporterMemberView["status"], string> = { INVITED: "Invited", ACTIVE: "Active", DISABLED: "Switched off" };

/**
 * FLT-012: transporter portal logins. Used by fleet staff on the transporter
 * page (`basePath` = /api/tenant/fleet/transporters/<id>/portal-members) and by
 * a portal admin on the portal's People page (/api/partner/members).
 */
export function TransporterMembersManager({ initial, basePath, selfMemberId = null, intro }: { initial: TransporterMemberView[]; basePath: string; selfMemberId?: string | null; intro?: string }) {
  const [members, setMembers] = useState(initial);
  const [form, setForm] = useState({ email: "", fullName: "", phone: "", role: "OPERATIONS" as Role });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function reload() {
    const res = await apiGet<{ members: TransporterMemberView[] }>(basePath);
    if (res.data) setMembers(res.data.members);
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setBusy("invite");
    const res = await apiPost<{ member: TransporterMemberView }>(basePath, { ...form, phone: form.phone || null });
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success(`Invite sent to ${form.email}`);
    setForm({ email: "", fullName: "", phone: "", role: "OPERATIONS" });
    void reload();
  }

  async function patch(m: TransporterMemberView, body: { role?: Role; active?: boolean }) {
    if (body.active === false) {
      const ok = await confirm({ title: `Switch off ${m.fullName}'s login?`, description: "They are signed out at once and can't sign in until the login is switched back on.", confirmLabel: "Switch off", destructive: true });
      if (!ok) return;
    }
    setBusy(m.id);
    const res = await apiPatch<{ member: TransporterMemberView }>(`${basePath}/${m.id}`, body);
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success(body.role ? "Role changed. They are signed out so the change applies now." : body.active ? "Login switched on" : "Login switched off");
    void reload();
  }

  async function sendLink(m: TransporterMemberView) {
    const ok = await confirm({ title: m.status === "INVITED" ? `Send ${m.fullName} a new invite?` : `Send ${m.fullName} a set-password link?`, description: "Any earlier link stops working.", confirmLabel: "Send link" });
    if (!ok) return;
    setBusy(m.id);
    const res = await apiPost(`${basePath}/${m.id}/link`, {});
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success(`Link sent to ${m.email}`);
    void reload();
  }

  return (
    <div className="flex flex-col gap-4">
      {confirmDialog}
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Give someone a portal login</h2>
        <p className="text-xs text-muted-foreground">{intro ?? "They get an e-mail with a link to set their own password, then sign in at /partner on this workspace."}</p>
        <form onSubmit={invite} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto_auto] lg:items-end">
          <div className="grid gap-1"><Label htmlFor="tm-name">Full name</Label><Input id="tm-name" required minLength={2} maxLength={120} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></div>
          <div className="grid gap-1"><Label htmlFor="tm-email">E-mail</Label><Input id="tm-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="grid gap-1"><Label htmlFor="tm-phone">Phone (optional)</Label><Input id="tm-phone" type="tel" maxLength={32} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          <div className="grid gap-1">
            <Label htmlFor="tm-role">Role</Label>
            <select id="tm-role" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          <Button type="submit" disabled={busy === "invite"}>{busy === "invite" ? "Sending…" : "Send invite"}</Button>
        </form>
        <ul className="mt-3 grid gap-1 text-xs text-muted-foreground">
          {ROLES.map((r) => <li key={r.value}><span className="font-medium text-foreground">{r.label}:</span> {r.help}</li>)}
        </ul>
      </section>

      <section className="rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Portal logins</h2></header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-border">
              {members.length === 0 ? <tr><td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">No portal logins yet.</td></tr> : null}
              {members.map((m) => {
                const self = m.id === selfMemberId;
                return (
                  <tr key={m.id}>
                    <td className="px-4 py-2"><p className="font-medium">{m.fullName}{self ? " (you)" : ""}</p><p className="text-xs text-muted-foreground">{m.email}{m.phone ? ` · ${m.phone}` : ""}</p></td>
                    <td className="px-4 py-2">
                      <select aria-label={`Role for ${m.fullName}`} className="h-8 rounded-md border border-input bg-background px-2 text-sm" value={m.role} disabled={self || busy === m.id || m.status === "DISABLED"} onChange={(e) => void patch(m, { role: e.target.value as Role })}>
                        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-2"><Badge variant="outline" className={m.status === "DISABLED" ? "text-muted-foreground" : ""}>{STATUS_LABEL[m.status]}</Badge></td>
                    <td className="px-4 py-2 text-right">
                      {self ? null : (
                        <span className="inline-flex gap-2">
                          {m.status !== "DISABLED" ? <Button size="sm" variant="outline" disabled={busy === m.id} onClick={() => void sendLink(m)}>{m.status === "INVITED" ? "Re-send invite" : "Reset password"}</Button> : null}
                          {m.status === "DISABLED"
                            ? <Button size="sm" variant="outline" disabled={busy === m.id} onClick={() => void patch(m, { active: true })}>Switch on</Button>
                            : <Button size="sm" variant="outline" disabled={busy === m.id} onClick={() => void patch(m, { active: false })}>Switch off</Button>}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
