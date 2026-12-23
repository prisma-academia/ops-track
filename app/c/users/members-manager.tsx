"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MemberView } from "@/lib/client-portal/members";

type Role = MemberView["role"];
const ROLES: { value: Role; label: string; help: string }[] = [
  { value: "ADMIN", label: "Admin", help: "Everything, including vehicles, drivers, approvals and people." },
  { value: "FINANCE", label: "Finance", help: "Sees everything; downloads statements and invoices." },
  { value: "VIEWER", label: "Viewer", help: "Sees everything, changes nothing." },
];
const STATUS_LABEL: Record<MemberView["status"], string> = { INVITED: "Invited", ACTIVE: "Active", DISABLED: "Switched off" };

/** COM-003: invite people, change their role, switch logins off, re-send set-password links. */
export function MembersManager({ initial, selfMemberId }: { initial: MemberView[]; selfMemberId: string | null }) {
  const [members, setMembers] = useState(initial);
  const [form, setForm] = useState({ email: "", fullName: "", role: "VIEWER" as Role });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function reload() {
    const res = await apiGet<{ members: MemberView[] }>("/api/client/members");
    if (res.data) setMembers(res.data.members);
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setBusy("invite");
    const res = await apiPost<{ member: MemberView }>("/api/client/members", form);
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success(`Invite sent to ${form.email}`);
    setForm({ email: "", fullName: "", role: "VIEWER" });
    void reload();
  }

  async function patch(m: MemberView, body: { role?: Role; active?: boolean }) {
    if (body.active === false) {
      const ok = await confirm({ title: `Switch off ${m.fullName}'s login?`, description: "They are signed out at once and can't sign in until you switch them back on.", confirmLabel: "Switch off", destructive: true });
      if (!ok) return;
    }
    setBusy(m.id);
    const res = await apiPatch<{ member: MemberView }>(`/api/client/members/${m.id}`, body);
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success(body.role ? "Role changed. They are signed out so the change applies now." : body.active ? "Login switched on" : "Login switched off");
    void reload();
  }

  async function sendLink(m: MemberView) {
    const ok = await confirm({ title: m.status === "INVITED" ? `Send ${m.fullName} a new invite?` : `Send ${m.fullName} a set-password link?`, description: "Any earlier link stops working.", confirmLabel: "Send link" });
    if (!ok) return;
    setBusy(m.id);
    const res = await apiPost(`/api/client/members/${m.id}/link`, {});
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success(`Link sent to ${m.email}`);
    void reload();
  }

  return (
    <div className="flex flex-col gap-6">
      {confirmDialog}
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Invite someone</h2>
        <p className="text-xs text-muted-foreground">They get an e-mail with a link to set their own password. Each person signs in with their own e-mail.</p>
        <form onSubmit={invite} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
          <div className="grid gap-1"><Label htmlFor="m-name">Full name</Label><Input id="m-name" required minLength={2} maxLength={120} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></div>
          <div className="grid gap-1"><Label htmlFor="m-email">E-mail</Label><Input id="m-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="grid gap-1">
            <Label htmlFor="m-role">Role</Label>
            <select id="m-role" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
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
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">People on this account</h2><p className="text-xs text-muted-foreground">The account&apos;s own login is the owner and isn&apos;t listed here.</p></header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-border">
              {members.length === 0 ? <tr><td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">Nobody else yet. Invite your fleet manager or accountant above.</td></tr> : null}
              {members.map((m) => {
                const self = m.id === selfMemberId;
                return (
                  <tr key={m.id}>
                    <td className="px-4 py-2"><p className="font-medium">{m.fullName}{self ? " (you)" : ""}</p><p className="text-xs text-muted-foreground">{m.email}</p></td>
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
