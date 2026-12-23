"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiPatch, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";

export type IncidentRow = {
  id: string;
  type: string;
  status: "OPEN" | "RESOLVED" | "TOTAL_LOSS";
  occurredAt: string;
  location: string | null;
  description: string;
  litresLost: number;
  cost: number;
  economicImpact: string | null;
  claimStatus: "NONE" | "FILED" | "SETTLED" | "REJECTED";
  claimRef: string | null;
  claimAmount: number | null;
  recoveredAmount: number | null;
  resolution: string | null;
  /** FLT-006 follow-up: photos and documents (police report, towing receipt). */
  evidence?: { label: string; url: string }[];
};

const MAX_EVIDENCE = 10;

const TYPES = [
  ["BREAKDOWN", "Breakdown"],
  ["ACCIDENT", "Accident"],
  ["ROBBERY", "Robbery"],
  ["DIVERSION", "Diversion"],
  ["SPILL", "Spill"],
  ["OTHER", "Other"],
] as const;
const TYPE_LABEL = Object.fromEntries(TYPES) as Record<string, string>;
const IMPACT: Record<string, string> = {
  COMPANY_PNL: "Company bears it",
  TRANSPORTER_RECOVERY: "Recovered from transporter",
  SUPPLIER_CREDIT: "Supplier credit",
  INFORMATIONAL: "No charge",
};
const STATUS: Record<IncidentRow["status"], string> = { OPEN: "Open", RESOLVED: "Resolved", TOTAL_LOSS: "Total loss" };
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
const when = (s: string) => new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** FLT-006: incidents on this trip; report one while it is in transit. */
export function TripIncidents({ transportId, inTransit, incidents }: { transportId: string; inTransit: boolean; incidents: IncidentRow[] }) {
  const router = useRouter();
  const [reporting, setReporting] = useState(false);
  const [acting, setActing] = useState<{ incident: IncidentRow; action: "resolve" | "total_loss" | "claim" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ type: "BREAKDOWN", occurredAt: localNow(), location: "", description: "", litresLost: "0", cost: "0" });
  const [note, setNote] = useState("");
  const [claim, setClaim] = useState({ claimStatus: "FILED", claimRef: "", claimAmount: "", recoveredAmount: "" });
  const [files, setFiles] = useState<File[]>([]);

  const report = async () => {
    setBusy(true);
    // FLT-006 follow-up: photos and documents go through the checked server upload first.
    const evidence: { label: string; url: string }[] = [];
    for (const file of files.slice(0, MAX_EVIDENCE)) {
      const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", file);
      if (!up.ok) {
        setBusy(false);
        return void toast.error(`${file.name}: ${up.message}`);
      }
      evidence.push({ label: file.name.slice(0, 120) || "Photo", url: up.publicUrl || up.key });
    }
    const res = await apiPost(`/api/tenant/fleet/transports/${transportId}/incidents`, {
      type: form.type,
      occurredAt: new Date(form.occurredAt).toISOString(),
      location: form.location || undefined,
      description: form.description,
      litresLost: Number(form.litresLost) || 0,
      cost: Number(form.cost) || 0,
      ...(evidence.length ? { evidence } : {}),
    });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Incident reported.");
    setReporting(false);
    setFiles([]);
    router.refresh();
  };

  const act = async () => {
    if (!acting) return;
    setBusy(true);
    const body =
      acting.action === "claim"
        ? {
            action: "claim",
            claimStatus: claim.claimStatus,
            claimRef: claim.claimRef || undefined,
            claimAmount: claim.claimAmount ? Number(claim.claimAmount) : undefined,
            recoveredAmount: claim.recoveredAmount ? Number(claim.recoveredAmount) : undefined,
          }
        : { action: acting.action, resolution: note };
    const res = await apiPatch(`/api/tenant/fleet/incidents/${acting.incident.id}`, body);
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Saved.");
    setActing(null);
    setNote("");
    router.refresh();
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="text-base">Incidents</CardTitle>
        {inTransit && (
          <Button size="sm" variant="outline" onClick={() => setReporting(true)}>
            Report incident
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {incidents.length === 0 && <p className="text-sm text-muted-foreground">No incidents on this trip.</p>}
        {incidents.map((i) => (
          <div key={i.id} className="space-y-1 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{TYPE_LABEL[i.type] ?? i.type}</span>
              <Badge variant={i.status === "OPEN" ? "default" : "outline"}>{STATUS[i.status]}</Badge>
              <span className="text-muted-foreground">{when(i.occurredAt)}{i.location ? ` · ${i.location}` : ""}</span>
            </div>
            <p>{i.description}</p>
            <p className="text-muted-foreground">
              {i.litresLost > 0 ? `${i.litresLost.toLocaleString("en-NG")} L lost · ` : ""}
              {i.cost > 0 ? `${naira(i.cost)} cost · ` : ""}
              {i.economicImpact ? IMPACT[i.economicImpact] : "No loss recorded"}
              {i.claimStatus !== "NONE" && ` · Insurance ${i.claimStatus.toLowerCase()}${i.claimRef ? ` (${i.claimRef})` : ""}${i.recoveredAmount !== null ? `, ${naira(i.recoveredAmount)} recovered` : ""}`}
            </p>
            {i.resolution && <p className="text-muted-foreground">Outcome: {i.resolution}</p>}
            {i.evidence?.length ? (
              <p className="flex flex-wrap gap-x-3 gap-y-1">
                {i.evidence.map((e, n) => (
                  <a key={n} className="underline underline-offset-2" href={e.url} target="_blank" rel="noreferrer">{e.label}</a>
                ))}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2 pt-1">
              {i.status === "OPEN" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setActing({ incident: i, action: "resolve" })}>Resolve</Button>
                  {inTransit && (
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => setActing({ incident: i, action: "total_loss" })}>
                      Total loss
                    </Button>
                  )}
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setActing({ incident: i, action: "claim" })}>Insurance claim</Button>
            </div>
          </div>
        ))}
      </CardContent>

      <Dialog open={reporting} onOpenChange={setReporting}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Report an incident</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="inc-type">What happened</Label>
              <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
                <SelectTrigger id="inc-type" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TYPES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inc-when">When</Label>
              <Input id="inc-when" type="datetime-local" value={form.occurredAt} onChange={(e) => setForm({ ...form, occurredAt: e.target.value })} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="inc-where">Where</Label>
              <Input id="inc-where" placeholder="e.g. Zaria–Kano road, km 40" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="inc-desc">Details</Label>
              <Textarea id="inc-desc" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inc-litres">Litres lost</Label>
              <Input id="inc-litres" inputMode="decimal" value={form.litresLost} onChange={(e) => setForm({ ...form, litresLost: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inc-cost">Cost (₦): towing, repairs, police</Label>
              <Input id="inc-cost" inputMode="decimal" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="inc-files">Photos or documents (up to {MAX_EVIDENCE})</Label>
              <Input id="inc-files" type="file" multiple accept="image/*,application/pdf" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, MAX_EVIDENCE))} />
              {files.length ? <p className="text-xs text-muted-foreground">{files.length} file{files.length === 1 ? "" : "s"} chosen</p> : null}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReporting(false)}>Cancel</Button>
            <Button onClick={report} disabled={busy || form.description.trim().length < 5}>{busy ? "Saving…" : "Report"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={acting !== null} onOpenChange={(o) => !o && setActing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {acting?.action === "resolve" ? "Resolve incident" : acting?.action === "total_loss" ? "Declare a total loss" : "Insurance claim"}
            </DialogTitle>
          </DialogHeader>
          {acting?.action === "claim" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cl-status">Status</Label>
                <Select value={claim.claimStatus} onValueChange={(v) => setClaim({ ...claim, claimStatus: v })}>
                  <SelectTrigger id="cl-status" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["NONE", "FILED", "SETTLED", "REJECTED"].map((s) => <SelectItem key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cl-ref">Claim reference</Label>
                <Input id="cl-ref" value={claim.claimRef} onChange={(e) => setClaim({ ...claim, claimRef: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cl-amt">Claimed (₦)</Label>
                <Input id="cl-amt" inputMode="decimal" value={claim.claimAmount} onChange={(e) => setClaim({ ...claim, claimAmount: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cl-rec">Recovered (₦)</Label>
                <Input id="cl-rec" inputMode="decimal" value={claim.recoveredAmount} onChange={(e) => setClaim({ ...claim, recoveredAmount: e.target.value })} />
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="act-note">{acting?.action === "total_loss" ? "What happened to the load (closes the trip as a loss)" : "Outcome"}</Label>
              <Textarea id="act-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setActing(null)}>Cancel</Button>
            <Button onClick={act} disabled={busy || (acting?.action !== "claim" && note.trim().length < 3)} variant={acting?.action === "total_loss" ? "destructive" : "default"}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
