import { Badge } from "@/components/ui/badge";
import type { MemberView } from "@/lib/client-portal/members";

const ROLE: Record<MemberView["role"], string> = { ADMIN: "Admin", FINANCE: "Finance", VIEWER: "Viewer" };
const STATUS: Record<MemberView["status"], string> = { INVITED: "Invited", ACTIVE: "Active", DISABLED: "Switched off" };

/** COM-003: who else signs in to this client's portal (managed by the client's own admins). */
export function ClientMembers({ members }: { members: MemberView[] }) {
  if (!members.length) return null;
  return (
    <section className="rounded-xl border border-border bg-card">
      <header className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Client portal users</h2>
        <p className="text-xs text-muted-foreground">People the client added to its own account. The client&apos;s admins manage them.</p>
      </header>
      <ul className="divide-y divide-border text-sm">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
            <span><span className="font-medium">{m.fullName}</span> <span className="text-muted-foreground">· {m.email}</span></span>
            <span className="flex gap-2"><Badge variant="secondary">{ROLE[m.role]}</Badge><Badge variant="outline">{STATUS[m.status]}</Badge></span>
          </li>
        ))}
      </ul>
    </section>
  );
}
