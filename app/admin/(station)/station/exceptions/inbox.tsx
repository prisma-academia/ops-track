"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import { EXCEPTION_RULES, RESOLUTION_LABEL, SEVERITY_LABEL } from "@/lib/exceptions/rules";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type Category = keyof typeof EXCEPTION_RULES;
type Action = "triage" | "investigate" | "resolve" | "verify" | "reject_resolution";
type Item = {
  id: string; title: string; category: Category; status: string; severity: Severity; dueAt: string; overdue: boolean;
  escalationLevel: number; resolutionType: string | null; resolvedById: string | null; remark: string | null;
  station: { id: string; name: string }; owner: Person | null;
  actions: Action[];
};
type Person = { id: string; firstName: string | null; lastName: string | null };

const CATEGORY_LABEL: Record<Category, string> = {
  INVENTORY_VARIANCE: "Stock variance", CASH_DISCREPANCY: "Cash gap", EQUIPMENT_FAULT: "Equipment fault", INCIDENT_REPORT: "Incident", OTHER: "Other",
};
const STATUS_LABEL: Record<string, string> = {
  OPEN: "New", APPROVED: "Acknowledged", TRIAGED: "Triaged", INVESTIGATING: "Investigating", ESCALATED: "Escalated", RESOLVED: "Awaiting verification", CLOSED: "Closed",
};
const ACTION_LABEL: Record<Action, string> = {
  triage: "Triage", investigate: "Investigate", resolve: "Resolve", verify: "Verify & close", reject_resolution: "Send back",
};
const SEVERITY_STYLE: Record<Severity, string> = {
  CRITICAL: "border-destructive/40 bg-destructive/10 text-destructive",
  HIGH: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  MEDIUM: "border-border bg-muted text-foreground",
  LOW: "border-border text-muted-foreground",
};
const name = (p: Person | null) => (p ? [p.firstName, p.lastName].filter(Boolean).join(" ") || "Unnamed" : "Unassigned");
type View = "all" | "overdue" | "mine" | "verify";

export function ExceptionsInbox({ items, counts, staff, me, canAct }: { items: Item[]; counts: { total: number; overdue: number; awaitingVerification: number }; staff: Person[]; me: string; canAct: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<View>("all");
  const [open, setOpen] = useState<{ item: Item; action: Action } | null>(null);
  const [ownerId, setOwnerId] = useState<string>("");
  const [severity, setSeverity] = useState<Severity>("MEDIUM");
  const [resolution, setResolution] = useState<string>("");
  const [remark, setRemark] = useState("");
  const [pending, setPending] = useState(false);

  const shown = useMemo(() => items.filter((i) =>
    view === "overdue" ? i.overdue : view === "mine" ? i.owner?.id === me : view === "verify" ? i.status === "RESOLVED" : true), [items, view, me]);

  function start(item: Item, action: Action) {
    setOpen({ item, action });
    setOwnerId(item.owner?.id ?? "");
    setSeverity(item.severity);
    setResolution("");
    setRemark("");
  }

  async function submit() {
    if (!open) return;
    setPending(true);
    const { item, action } = open;
    const res = await apiPost(`/api/tenant/tickets/${item.id}/exception`, {
      action,
      ...(action === "triage" ? { ownerId: ownerId || null, severity } : {}),
      ...(action === "resolve" ? { resolutionType: resolution } : {}),
      ...(remark.trim() ? { remark: remark.trim() } : {}),
    });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`${ACTION_LABEL[action]}: done`);
    setOpen(null);
    router.refresh();
  }

  const tabs: { key: View; label: string; n: number }[] = [
    { key: "all", label: "Open", n: counts.total },
    { key: "overdue", label: "Overdue", n: counts.overdue },
    { key: "mine", label: "Mine", n: items.filter((i) => i.owner?.id === me).length },
    { key: "verify", label: "To verify", n: counts.awaitingVerification },
  ];
  const needsRemark = open && (open.action === "resolve" || open.action === "reject_resolution");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Exceptions</h1>
        <p className="text-sm text-muted-foreground">Stock variances, cash gaps, faults and incidents in one place. Overdue items come first.</p>
      </div>

      <div role="tablist" aria-label="Filter exceptions" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Button key={t.key} role="tab" aria-selected={view === t.key} size="sm" variant={view === t.key ? "default" : "outline"} onClick={() => setView(t.key)}>
            {t.label} <span className="ml-1 tabular-nums opacity-70">{t.n}</span>
          </Button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing here. New exceptions appear as stations raise them.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {shown.map((i) => (
            <li key={i.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className={SEVERITY_STYLE[i.severity]}>{SEVERITY_LABEL[i.severity]}</Badge>
                  <Badge variant="outline">{STATUS_LABEL[i.status] ?? i.status}</Badge>
                  {i.overdue ? <Badge variant="outline" className="border-destructive/40 text-destructive">Overdue{i.escalationLevel > 1 ? ` ×${i.escalationLevel}` : ""}</Badge> : null}
                  <span className="text-xs text-muted-foreground">{CATEGORY_LABEL[i.category]}</span>
                </div>
                <Link href={`/admin/station/tickets/${i.id}`} className="block truncate font-medium hover:underline">{i.title}</Link>
                <p className="text-xs text-muted-foreground">
                  {i.station.name} · {name(i.owner)} · due {formatDateTime(i.dueAt)}
                  {i.resolutionType ? ` · ${RESOLUTION_LABEL[i.resolutionType] ?? i.resolutionType}` : ""}
                </p>
              </div>
              {canAct ? (
                <div className="flex shrink-0 flex-wrap gap-2">
                  {i.actions.filter((a) => !((a === "verify" || a === "reject_resolution") && i.resolvedById === me)).map((a) => (
                    <Button key={a} size="sm" variant={a === "resolve" || a === "verify" ? "default" : "outline"} onClick={() => start(i, a)}>{ACTION_LABEL[a]}</Button>
                  ))}
                  {i.status === "RESOLVED" && i.resolvedById === me ? <span className="self-center text-xs text-muted-foreground">Someone else verifies</span> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          {open ? (
            <>
              <DialogHeader>
                <DialogTitle>{ACTION_LABEL[open.action]}</DialogTitle>
                <DialogDescription>{open.item.title}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                {open.action === "triage" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="exc-owner">Owner</Label>
                      <Select value={ownerId} onValueChange={(v) => setOwnerId(v ?? "")}>
                        <SelectTrigger id="exc-owner"><SelectValue placeholder="Choose who handles it" /></SelectTrigger>
                        <SelectContent>{staff.map((p) => <SelectItem key={p.id} value={p.id}>{name(p)}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="exc-sev">Severity (sets the deadline)</Label>
                      <Select value={severity} onValueChange={(v) => v && setSeverity(v as Severity)}>
                        <SelectTrigger id="exc-sev"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as Severity[]).map((s) => <SelectItem key={s} value={s}>{SEVERITY_LABEL[s]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  </>
                ) : null}
                {open.action === "resolve" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="exc-res">How was it resolved?</Label>
                    <Select value={resolution} onValueChange={(v) => setResolution(v ?? "")}>
                      <SelectTrigger id="exc-res"><SelectValue placeholder="Choose a resolution" /></SelectTrigger>
                      <SelectContent>
                        {EXCEPTION_RULES[open.item.category].resolutions.map((r) => <SelectItem key={r} value={r}>{RESOLUTION_LABEL[r] ?? r}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                <div className="space-y-1.5">
                  <Label htmlFor="exc-remark">{open.action === "reject_resolution" ? "Why isn't the resolution accepted?" : open.action === "resolve" ? "What was done?" : "Note (optional)"}</Label>
                  <Textarea id="exc-remark" rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(null)}>Cancel</Button>
                <Button disabled={pending || (open.action === "resolve" && !resolution) || (!!needsRemark && !remark.trim())} onClick={submit}>
                  {pending ? "Saving…" : ACTION_LABEL[open.action]}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
