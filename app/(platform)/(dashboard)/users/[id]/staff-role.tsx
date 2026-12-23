"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ASSIGNABLE_STAFF_ROLES, STAFF_ROLE_INFO, type StaffRole } from "@/lib/auth/staff-roles";

/**
 * CON-001: pick a staff member's console role. Applying it replaces their
 * permissions. When another staff member could approve, the change waits for
 * them (todov1/22 §2.1 four-eyes) and the reason is required.
 */
export function StaffRolePicker({ userId, current, canAssignOwner }: { userId: string; current: StaffRole; canAssignOwner: boolean }) {
  const router = useRouter();
  const [role, setRole] = useState<string>(current === "CUSTOM" ? "" : current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const options = ASSIGNABLE_STAFF_ROLES.filter((r) => r !== "OWNER" || canAssignOwner || current === "OWNER");
  const chosen = role ? STAFF_ROLE_INFO[role as StaffRole] : null;

  async function save() {
    if (!role || role === current) return;
    setPending(true);
    setError(null);
    setInfo(null);
    const res = await apiPut<{ pending: boolean }>(`/api/platform/users/${userId}/staff-role`, { role, reason: reason.trim() || undefined });
    setPending(false);
    if (res.error) return setError(res.error.message);
    if (res.data?.pending) {
      setInfo("Sent for approval. Another staff member has to approve it in Approvals before it takes effect (72 hours).");
    } else {
      setInfo("Role saved. Their permissions now match this role.");
    }
    setReason("");
    router.refresh();
  }

  return (
    <div className="mt-6 flex flex-col gap-2 border-t border-border pt-4">
      <Label htmlFor="staff-role">Console role</Label>
      <p className="text-xs text-muted-foreground">
        Now: <span className="font-medium text-foreground">{STAFF_ROLE_INFO[current].label}</span>
        {current === "CUSTOM" ? " (permissions picked one by one)" : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger id="staff-role" className="w-56"><SelectValue placeholder="Choose a role" /></SelectTrigger>
          <SelectContent>
            {options.map((r) => (
              <SelectItem key={r} value={r}>{STAFF_ROLE_INFO[r].label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label="Reason for the change"
          className="w-64"
          placeholder="Reason (needed for approval)"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button type="button" size="sm" onClick={save} disabled={pending || !role || role === current}>
          {pending ? "Saving…" : "Apply role"}
        </Button>
      </div>
      {chosen ? <p className="text-xs text-muted-foreground">{chosen.description} Applying it replaces their current permissions.</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {info ? <p role="status" className="text-sm text-emerald-700">{info}</p> : null}
    </div>
  );
}
