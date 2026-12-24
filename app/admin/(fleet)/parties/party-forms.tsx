"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch, apiPost } from "@/lib/client/api";
import { ROLE_LABEL } from "@/lib/parties/terms";
import { useConfirm } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * DM-004: the owner's counterparty actions: add one by hand, correct its
 * details, add or switch off a role, and undo a merge. Legacy records
 * (customers, suppliers, clients…) are never changed from here.
 */

type Role = keyof typeof ROLE_LABEL;
const ROLES = Object.keys(ROLE_LABEL) as Role[];

export type PartyFields = {
  kind: "ORGANIZATION" | "PERSON";
  legalName: string;
  tradingName: string;
  tin: string;
  rcNumber: string;
  email: string;
  phone: string;
  address: string;
  state: string;
  lga: string;
  contactPerson: string;
  contactPhone: string;
};

const EMPTY: PartyFields = { kind: "ORGANIZATION", legalName: "", tradingName: "", tin: "", rcNumber: "", email: "", phone: "", address: "", state: "", lga: "", contactPerson: "", contactPhone: "" };

const FIELDS: { key: Exclude<keyof PartyFields, "kind">; label: string; max: number; type?: string }[] = [
  { key: "legalName", label: "Legal name", max: 160 },
  { key: "tradingName", label: "Trading name", max: 160 },
  { key: "tin", label: "TIN", max: 40 },
  { key: "rcNumber", label: "RC number", max: 40 },
  { key: "email", label: "Email", max: 160, type: "email" },
  { key: "phone", label: "Phone", max: 40, type: "tel" },
  { key: "address", label: "Address", max: 300 },
  { key: "state", label: "State", max: 60 },
  { key: "lga", label: "LGA", max: 60 },
  { key: "contactPerson", label: "Contact person", max: 120 },
  { key: "contactPhone", label: "Contact phone", max: 40, type: "tel" },
];

function DetailsForm({ value, onChange, idPrefix }: { value: PartyFields; onChange: (v: PartyFields) => void; idPrefix: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-kind`}>Kind</Label>
        <select id={`${idPrefix}-kind`} className="h-9 rounded-md border bg-background px-2 text-sm" value={value.kind} onChange={(e) => onChange({ ...value, kind: e.target.value as PartyFields["kind"] })}>
          <option value="ORGANIZATION">Business</option>
          <option value="PERSON">Person</option>
        </select>
      </div>
      {FIELDS.map((f) => (
        <div key={f.key} className={`flex flex-col gap-1.5 ${f.key === "legalName" || f.key === "address" ? "sm:col-span-2" : ""}`}>
          <Label htmlFor={`${idPrefix}-${f.key}`}>{f.label}{f.key === "legalName" ? " (required)" : ""}</Label>
          <Input id={`${idPrefix}-${f.key}`} type={f.type ?? "text"} maxLength={f.max} value={value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })} />
        </div>
      ))}
    </div>
  );
}

const payload = (v: PartyFields) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? x.trim() : x]));

/** "Add counterparty" on the list. */
export function NewPartyButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<PartyFields>(EMPTY);
  const [roles, setRoles] = useState<Role[]>(["CUSTOMER"]);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const res = await apiPost<{ party: { id: string } }>("/api/tenant/parties", { ...payload(value), roles });
    setBusy(false);
    if (res.error || !res.data) return toast.error(res.error?.message ?? "Couldn't add the counterparty.");
    toast.success("Counterparty added.");
    setOpen(false);
    setValue(EMPTY);
    router.push(`/admin/parties/${res.data.party.id}`);
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>Add counterparty</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add a counterparty</DialogTitle>
            <DialogDescription>For a business or person you deal with that has no customer, supplier, client or transporter record yet. It shows balances once postings are tagged with it.</DialogDescription>
          </DialogHeader>
          <DetailsForm value={value} onChange={setValue} idPrefix="new-party" />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">Roles (at least one)</legend>
            <div className="flex flex-wrap gap-3">
              {ROLES.map((r) => (
                <label key={r} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))} />
                  {ROLE_LABEL[r]}
                </label>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={busy || value.legalName.trim().length < 2 || roles.length === 0}>{busy ? "Saving…" : "Add counterparty"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Owner actions on the counterparty page. */
export function PartyActions({ partyId, status, initial, mergedIntoName }: { partyId: string; status: "ACTIVE" | "INACTIVE" | "MERGED"; initial: PartyFields & { status: "ACTIVE" | "INACTIVE" | "MERGED" }; mergedIntoName: string | null }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [editOpen, setEditOpen] = useState(false);
  const [roleOpen, setRoleOpen] = useState(false);
  const [value, setValue] = useState<PartyFields>(initial);
  const [role, setRole] = useState<Role>("CUSTOMER");
  const [termsDays, setTermsDays] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveDetails() {
    setBusy(true);
    const res = await apiPatch(`/api/tenant/parties/${partyId}`, payload(value));
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success("Details saved.");
    setEditOpen(false);
    router.refresh();
  }

  async function setActive(active: boolean) {
    const res = await apiPatch(`/api/tenant/parties/${partyId}`, { status: active ? "ACTIVE" : "INACTIVE" });
    if (res.error) return toast.error(res.error.message);
    router.refresh();
  }

  async function addRole() {
    const days = termsDays.trim() ? Number(termsDays) : undefined;
    if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 365)) return toast.error("Payment terms are 0 to 365 days.");
    const withDays = role === "CUSTOMER" || role === "SUPPLIER" || role === "TRANSPORTER";
    const terms = { ...(withDays && days !== undefined ? { paymentTermsDays: days } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) };
    setBusy(true);
    const res = await apiPost(`/api/tenant/parties/${partyId}/roles`, { role, terms });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success("Role added.");
    setRoleOpen(false);
    setTermsDays("");
    setNotes("");
    router.refresh();
  }

  async function unmerge() {
    const ok = await confirm({
      title: "Undo this merge?",
      description: `This counterparty comes back on its own, with the records the merge moved to ${mergedIntoName ?? "the other one"}. Details the merge copied across are cleared there if nobody changed them since. No money moves.`,
      confirmLabel: "Undo merge",
    });
    if (!ok) return;
    const res = await apiPost<{ rolesMovedBack: number; rolesExpected: number }>(`/api/tenant/parties/${partyId}/unmerge`, {});
    if (res.error || !res.data) return toast.error(res.error?.message ?? "Couldn't undo the merge.");
    const d = res.data;
    toast.success(d.rolesMovedBack === d.rolesExpected ? "Merge undone." : `Merge undone. ${d.rolesMovedBack} of ${d.rolesExpected} linked records came back; the rest had been moved since.`);
    router.refresh();
  }

  if (status === "MERGED") {
    return (
      <>
        <Button variant="outline" onClick={() => void unmerge()}>Undo merge</Button>
        {confirmDialog}
      </>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setEditOpen(true)}>Edit details</Button>
      <Button variant="outline" onClick={() => setRoleOpen(true)}>Add role</Button>
      <Button variant="ghost" onClick={() => void setActive(initial.status !== "ACTIVE")}>{initial.status === "ACTIVE" ? "Mark inactive" : "Mark active"}</Button>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit details</DialogTitle>
            <DialogDescription>Corrects the counterparty only. The customer, supplier, client or transporter records linked to it keep their own details.</DialogDescription>
          </DialogHeader>
          <DetailsForm value={value} onChange={setValue} idPrefix="edit-party" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={saveDetails} disabled={busy || value.legalName.trim().length < 2}>{busy ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={roleOpen} onOpenChange={setRoleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a role</DialogTitle>
            <DialogDescription>A role added here has no customer, supplier or client record behind it.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="role-kind">Role</Label>
              <select id="role-kind" className="h-9 rounded-md border bg-background px-2 text-sm" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                ))}
              </select>
            </div>
            {(role === "CUSTOMER" || role === "SUPPLIER" || role === "TRANSPORTER") && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="role-days">Payment terms in days (optional)</Label>
                <Input id="role-days" inputMode="numeric" value={termsDays} onChange={(e) => setTermsDays(e.target.value.replace(/[^\d]/g, ""))} className="w-32" />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="role-notes">Notes (optional)</Label>
              <Input id="role-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRoleOpen(false)}>Cancel</Button>
            <Button onClick={addRole} disabled={busy}>{busy ? "Saving…" : "Add role"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Switch one role off or on (the link and its balances stay). */
export function RoleToggle({ partyId, roleId, active }: { partyId: string; roleId: string; active: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    const res = await apiPatch(`/api/tenant/parties/${partyId}/roles/${roleId}`, { active: !active });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    router.refresh();
  }
  return (
    <Button size="sm" variant="ghost" onClick={() => void toggle()} disabled={busy}>
      {active ? "Switch off" : "Switch on"}
    </Button>
  );
}
