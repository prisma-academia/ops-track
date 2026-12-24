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
  pump: { id: string; name: string; status: PumpStatus } | null;
  /** US-4.4: STAFF_RECEIVABLE resolutions name who owes the shortage. */
  chargedTo?: Person | null; chargedAmount?: number | null;
  actions: Action[];
};
type FleetItem = {
  id: string; source: "trip_incident" | "document_expiry" | "receipt_shortage" | "driver_cash_approval"; title: string; kind: string; severity: Severity;
  dueAt: string; overdue: boolean; where: string; href: string;
  /** Q12: on driver_cash_approval rows, who settled it (they can't approve it). */
  settledById?: string;
};
/** Q12: rows that wait for someone to approve (listed under "To verify" too). */
const isApproval = (f: FleetItem) => f.source === "driver_cash_approval";
const FLEET_LINK: Record<FleetItem["source"], string> = {
  trip_incident: "Open the trip", receipt_shortage: "Open the waybill", document_expiry: "Renew", driver_cash_approval: "Review and approve",
};
type Person = { id: string; firstName: string | null; lastName: string | null };
type PumpStatus = "ACTIVE" | "MAINTENANCE" | "OFFLINE" | "ISSUE";
/** EXC-002: where an equipment fault's pump stands. */
const PUMP_STATUS_LABEL: Record<PumpStatus, string> = { ACTIVE: "in service", MAINTENANCE: "under repair", OFFLINE: "offline", ISSUE: "out of service" };

/** One row in the list: a station exception (actionable here) or a fleet item (handled on its own page). */
type Row =
  | { type: "ticket"; key: string; severity: Severity; dueAt: string; overdue: boolean; kind: string; place: string; item: Item }
  | { type: "fleet"; key: string; severity: Severity; dueAt: string; overdue: boolean; kind: string; place: string; item: FleetItem };

const CATEGORY_LABEL: Record<Category, string> = {
  INVENTORY_VARIANCE: "Stock variance", CASH_DISCREPANCY: "Cash gap", EQUIPMENT_FAULT: "Equipment fault", INCIDENT_REPORT: "Incident", OTHER: "Other", OFFLINE_CLIENT_FILL: "Offline client fill",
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
const RANK: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
/** What verifying each resolution does to the books (EXC-001 postings). */
const POSTS: Record<string, string> = {
  WRITE_OFF_LOSS: "Verifying moves the cost of the missing litres from cost of fuel sold to product losses.",
  GAIN_ADJUSTMENT: "Verifying books the extra litres at cost as a stock gain.",
  WRITE_OFF: "Verifying writes the shortage off from staff receivables to expenses.",
  FOUND: "Verifying moves the shortage from staff receivables back into cash on hand.",
  STAFF_RECEIVABLE: "The shortage stays on staff receivables, where the day put it.",
};
const name = (p: Person | null) => (p ? [p.firstName, p.lastName].filter(Boolean).join(" ") || "Unnamed" : "Unassigned");
type View = "all" | "overdue" | "mine" | "verify";
const ALL = "__all";

/** "due in 3 h", "5 h late", "due in 2 days". */
function clock(dueAt: string, now: number) {
  const ms = new Date(dueAt).getTime() - now;
  const h = Math.round(Math.abs(ms) / 3_600_000);
  const span = h < 1 ? "under an hour" : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
  return ms >= 0 ? `due in ${span}` : `${span} late`;
}

export function ExceptionsInbox({ items, fleetItems, counts, staff, me, canAct, now }: {
  items: Item[]; fleetItems: FleetItem[]; counts: { total: number; overdue: number; awaitingVerification: number };
  staff: Person[]; me: string; canAct: boolean; now: string;
}) {
  const router = useRouter();
  const nowMs = new Date(now).getTime();
  const [view, setView] = useState<View>("all");
  const [kind, setKind] = useState<string>(ALL);
  const [place, setPlace] = useState<string>(ALL);
  const [sev, setSev] = useState<string>(ALL);
  const [open, setOpen] = useState<{ item: Item; action: Action } | null>(null);
  const [ownerId, setOwnerId] = useState<string>("");
  const [severity, setSeverity] = useState<Severity>("MEDIUM");
  const [resolution, setResolution] = useState<string>("");
  const [remark, setRemark] = useState("");
  const [chargedToId, setChargedToId] = useState<string>("");
  const [chargedAmount, setChargedAmount] = useState("");
  const [pending, setPending] = useState(false);

  const rows = useMemo<Row[]>(() => {
    const all: Row[] = [
      ...items.map((i): Row => ({ type: "ticket", key: i.id, severity: i.severity, dueAt: i.dueAt, overdue: i.overdue, kind: CATEGORY_LABEL[i.category], place: i.station.name, item: i })),
      ...fleetItems.map((f): Row => ({ type: "fleet", key: f.id, severity: f.severity, dueAt: f.dueAt, overdue: f.overdue, kind: f.kind, place: f.where, item: f })),
    ];
    return all.sort((a, b) => Number(b.overdue) - Number(a.overdue) || RANK[a.severity] - RANK[b.severity] || new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  }, [items, fleetItems]);

  const kinds = useMemo(() => [...new Set(rows.map((r) => r.kind))].sort(), [rows]);
  const places = useMemo(() => [...new Set(rows.filter((r) => r.type === "ticket").map((r) => r.place))].sort(), [rows]);

  const shown = useMemo(() => rows.filter((r) => {
    if (kind !== ALL && r.kind !== kind) return false;
    if (place !== ALL && r.place !== place) return false;
    if (sev !== ALL && r.severity !== sev) return false;
    if (view === "overdue") return r.overdue;
    if (view === "mine") return r.type === "ticket" && r.item.owner?.id === me;
    if (view === "verify") return r.type === "ticket" ? r.item.status === "RESOLVED" : isApproval(r.item);
    return true;
  }), [rows, view, kind, place, sev, me]);

  function start(item: Item, action: Action) {
    setOpen({ item, action });
    setOwnerId(item.owner?.id ?? "");
    setSeverity(item.severity);
    setResolution("");
    setRemark("");
    setChargedToId("");
    setChargedAmount("");
  }

  async function submit() {
    if (!open) return;
    setPending(true);
    const { item, action } = open;
    const res = await apiPost<{ journalId: string | null; pump: { to: PumpStatus } | null }>(`/api/tenant/tickets/${item.id}/exception`, {
      action,
      ...(action === "triage" ? { ownerId: ownerId || null, severity } : {}),
      ...(action === "resolve" ? { resolutionType: resolution } : {}),
      ...(action === "resolve" && resolution === "STAFF_RECEIVABLE" ? { chargedToId: chargedToId || null, ...(chargedAmount.trim() ? { chargedAmount: Number(chargedAmount.replace(/,/g, "")) } : {}) } : {}),
      ...(remark.trim() ? { remark: remark.trim() } : {}),
    });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    const pumpNote = res.data?.pump && item.pump ? ` ${item.pump.name} is now ${PUMP_STATUS_LABEL[res.data.pump.to]}.` : "";
    toast.success((res.data?.journalId ? `${ACTION_LABEL[action]}: done, and posted to the books.` : `${ACTION_LABEL[action]}: done.`) + pumpNote);
    setOpen(null);
    router.refresh();
  }

  const fleetOverdue = fleetItems.filter((f) => f.overdue).length;
  const tabs: { key: View; label: string; n: number }[] = [
    { key: "all", label: "Open", n: counts.total + fleetItems.length },
    { key: "overdue", label: "Overdue", n: counts.overdue + fleetOverdue },
    ...(items.length || canAct ? [
      { key: "mine" as const, label: "Mine", n: items.filter((i) => i.owner?.id === me).length },
      { key: "verify" as const, label: "To verify", n: counts.awaitingVerification + fleetItems.filter(isApproval).length },
    ] : fleetItems.some(isApproval) ? [{ key: "verify" as const, label: "To approve", n: fleetItems.filter(isApproval).length }] : []),
  ];
  const needsRemark = open && (open.action === "resolve" || open.action === "reject_resolution");
  const verifyNote = open?.action === "verify" && open.item.resolutionType ? POSTS[open.item.resolutionType] : null;
  const resolveNote = open?.action === "resolve" && resolution ? POSTS[resolution] : null;
  // EXC-002: say what the step does to the faulty pump.
  const openPump = open && open.item.category === "EQUIPMENT_FAULT" ? open.item.pump : null;
  const pumpNote = !openPump || (openPump.status !== "ISSUE" && openPump.status !== "MAINTENANCE")
    ? null
    : open?.action === "verify"
      ? `Verifying returns ${openPump.name} to service, unless another fault on it is still open.`
      : open?.action === "investigate" || open?.action === "resolve" || open?.action === "reject_resolution"
        ? `${openPump.name} shows as under repair until the fix is verified.`
        : null;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Exceptions</h1>
        <p className="text-sm text-muted-foreground">
          Stock variances, cash gaps, faults and incidents in one place{fleetItems.length ? ", with trip incidents and expiring documents" : ""}{fleetItems.some(isApproval) ? ", and driver cash settlements waiting for approval" : ""}. Overdue items come first.
        </p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Filter exceptions" className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <Button key={t.key} role="tab" aria-selected={view === t.key} size="sm" variant={view === t.key ? "default" : "outline"} onClick={() => setView(t.key)}>
              {t.label} <span className="ml-1 tabular-nums opacity-70">{t.n}</span>
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={kind} onValueChange={(v) => setKind(v ?? ALL)}>
            <SelectTrigger size="sm" aria-label="Kind" className="w-40"><SelectValue placeholder="Every kind" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Every kind</SelectItem>
              {kinds.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
            </SelectContent>
          </Select>
          {places.length > 1 ? (
            <Select value={place} onValueChange={(v) => setPlace(v ?? ALL)}>
              <SelectTrigger size="sm" aria-label="Station" className="w-40"><SelectValue placeholder="Every station" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every station</SelectItem>
                {places.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : null}
          <Select value={sev} onValueChange={(v) => setSev(v ?? ALL)}>
            <SelectTrigger size="sm" aria-label="Severity" className="w-36"><SelectValue placeholder="Any severity" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Any severity</SelectItem>
              {(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as Severity[]).map((s) => <SelectItem key={s} value={s}>{SEVERITY_LABEL[s]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing here. New exceptions appear as they are raised.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {shown.map((r) => (
            <li key={r.key} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className={SEVERITY_STYLE[r.severity]}>{SEVERITY_LABEL[r.severity]}</Badge>
                  {r.type === "ticket" ? <Badge variant="outline">{STATUS_LABEL[r.item.status] ?? r.item.status}</Badge> : null}
                  {r.overdue ? (
                    <Badge variant="outline" className="border-destructive/40 text-destructive">
                      Overdue{r.type === "ticket" && r.item.escalationLevel > 1 ? ` ×${r.item.escalationLevel}` : ""}
                    </Badge>
                  ) : null}
                  <span className="text-xs text-muted-foreground">{r.kind}</span>
                </div>
                <Link href={r.type === "ticket" ? `/admin/station/tickets/${r.item.id}` : r.item.href} className="block truncate font-medium hover:underline">{r.item.title}</Link>
                <p className="text-xs text-muted-foreground">
                  {r.type === "ticket" ? `${r.item.station.name} · ${name(r.item.owner)} · ` : ""}
                  <span className={r.overdue ? "text-destructive" : undefined} title={formatDateTime(r.dueAt)}>{clock(r.dueAt, nowMs)}</span>
                  {r.type === "ticket" && r.item.resolutionType ? ` · ${RESOLUTION_LABEL[r.item.resolutionType] ?? r.item.resolutionType}` : ""}
                  {r.type === "ticket" && r.item.chargedTo ? ` (${name(r.item.chargedTo)}${r.item.chargedAmount != null ? `, ₦${r.item.chargedAmount.toLocaleString("en-NG")}` : ""})` : ""}
                  {r.type === "ticket" && r.item.category === "EQUIPMENT_FAULT" && r.item.pump ? ` · ${r.item.pump.name} ${PUMP_STATUS_LABEL[r.item.pump.status]}` : ""}
                </p>
              </div>
              {r.type === "fleet" ? (
                r.item.source === "driver_cash_approval" && r.item.settledById === me ? (
                  <span className="shrink-0 self-center text-xs text-muted-foreground">You settled it; someone else approves</span>
                ) : (
                  <Link href={r.item.href} className="shrink-0 text-sm text-primary hover:underline">{FLEET_LINK[r.item.source]}</Link>
                )
              ) : canAct ? (
                <div className="flex shrink-0 flex-wrap gap-2">
                  {r.item.actions.filter((a) => !((a === "verify" || a === "reject_resolution") && r.item.resolvedById === me)).map((a) => (
                    <Button key={a} size="sm" variant={a === "resolve" || a === "verify" ? "default" : "outline"} onClick={() => start(r.item, a)}>{ACTION_LABEL[a]}</Button>
                  ))}
                  {r.item.status === "RESOLVED" && r.item.resolvedById === me ? <span className="self-center text-xs text-muted-foreground">Someone else verifies</span> : null}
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
                        {EXCEPTION_RULES[open.item.category].resolutions.map((res) => <SelectItem key={res} value={res}>{RESOLUTION_LABEL[res] ?? res}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {resolveNote ? <p className="text-xs text-muted-foreground">{resolveNote}</p> : null}
                  </div>
                ) : null}
                {open.action === "resolve" && resolution === "STAFF_RECEIVABLE" ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="exc-charged">Who owes it?</Label>
                      <Select value={chargedToId} onValueChange={(v) => setChargedToId(v ?? "")}>
                        <SelectTrigger id="exc-charged"><SelectValue placeholder="Choose the staff member" /></SelectTrigger>
                        <SelectContent>{staff.map((p) => <SelectItem key={p.id} value={p.id}>{name(p)}</SelectItem>)}</SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground">For a shift handover, leave empty to charge the outgoing supervisor.</p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="exc-charged-amount">Amount (₦)</Label>
                      <input id="exc-charged-amount" inputMode="decimal" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={chargedAmount} onChange={(e) => setChargedAmount(e.target.value)} placeholder="Leave empty to use the recorded shortage" />
                    </div>
                  </>
                ) : null}
                {verifyNote ? <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">{verifyNote}</p> : null}
                {pumpNote ? <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">{pumpNote}</p> : null}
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
