"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ASSIGNABLE_STAFF_ROLES, STAFF_ROLE_INFO, type StaffRole } from "@/lib/auth/staff-roles";

/** CON-001: pick a staff member's console role. Applying it replaces their permissions. */
export function StaffRolePicker({ userId, current, canAssignOwner }: { userId: string; current: StaffRole; canAssignOwner: boolean }) {
  const router = useRouter();
  const [role, setRole] = useState<string>(current === "CUSTOM" ? "" : current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const options = ASSIGNABLE_STAFF_ROLES.filter((r) => r !== "OWNER" || canAssignOwner || current === "OWNER");
  const chosen = role ? STAFF_ROLE_INFO[role as StaffRole] : null;

  async function save() {
    if (!role || role === current) return;
    setPending(true);
    setError(null);
    setInfo(null);
    const res = await apiPut(`/api/platform/users/${userId}/staff-role`, { role });
    setPending(false);
    if (res.error) return setError(res.error.message);
    setInfo("Role saved. Their permissions now match this role.");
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
