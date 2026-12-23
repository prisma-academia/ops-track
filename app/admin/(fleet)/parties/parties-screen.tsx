"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { ROLE_LABEL } from "@/lib/parties/terms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Role = keyof typeof ROLE_LABEL;
type PartyRow = {
  id: string; kind: "ORGANIZATION" | "PERSON"; legalName: string; tradingName: string | null; tin: string | null; rcNumber: string | null;
  email: string | null; phone: string | null; state: string | null; status: "ACTIVE" | "INACTIVE" | "MERGED";
  roles: { id: string; role: Role; sourceType: string | null; sourceId: string | null; active: boolean }[];
};
type Side = { id: string; legalName: string; tin: string | null; rcNumber: string | null; phone: string | null; email: string | null; status: string; roles: { role: Role; label: string; sourceType: string | null }[] };
type Suggestion = { score: number; reasons: { code: string; label: string }[]; a: Side; b: Side };
type Backfill = { dryRun: boolean; created: number; skipped: number; bySource: Record<string, number> };

const ROLES = Object.keys(ROLE_LABEL) as Role[];

function RoleBadges({ roles }: { roles: { role: Role }[] }) {
  const unique = [...new Set(roles.map((r) => r.role))];
  return (
    <div className="flex flex-wrap gap-1">
      {unique.map((r) => (
        <Badge key={r} variant="outline">{ROLE_LABEL[r]}</Badge>
      ))}
    </div>
  );
}

export function PartiesScreen({ initialItems, initialTotal, pageSize, suggestions, canManage }: { initialItems: PartyRow[]; initialTotal: number; pageSize: number; suggestions: Suggestion[]; canManage: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [role, setRole] = useState<Role | "ALL">("ALL");
  const [loading, setLoading] = useState(false);
  const [pairs, setPairs] = useState(suggestions);
  const [merge, setMerge] = useState<{ pair: Suggestion; keep: "a" | "b" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Backfill | null>(null);
  const firstLoad = useRef(true);

  // After router.refresh() the server sends fresh props: start again from them.
  const [seen, setSeen] = useState({ initialItems, suggestions });
  if (seen.initialItems !== initialItems || seen.suggestions !== suggestions) {
    setSeen({ initialItems, suggestions });
    setItems(initialItems);
    setTotal(initialTotal);
    setPairs(suggestions);
    setPage(1);
    setQ("");
    setRole("ALL");
  }

  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false; // the server already rendered the first page
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams({ page: String(page), take: String(pageSize) });
      if (q.trim()) params.set("q", q.trim());
      if (role !== "ALL") params.set("role", role);
      const res = await apiGet<{ items: PartyRow[]; meta: { totalCount: number } }>(`/api/tenant/parties?${params}`, { signal: ctrl.signal });
      setLoading(false);
      if (res.error) {
        if (res.error.code !== "aborted") toast.error(res.error.message);
        return;
      }
      setItems(res.data!.items);
      setTotal(res.data!.meta.totalCount);
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [page, q, role, pageSize]);

  async function runBackfill(dryRun: boolean) {
    setBusy(true);
    const res = await apiPost<Backfill>("/api/tenant/parties/backfill", { dryRun });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    if (dryRun) return setPreview(res.data);
    setPreview(null);
    toast.success(`${res.data!.created} counterparties created`);
    router.refresh();
  }

  async function confirmMerge() {
    if (!merge) return;
    const keep = merge.keep === "a" ? merge.pair.a : merge.pair.b;
    const drop = merge.keep === "a" ? merge.pair.b : merge.pair.a;
    setBusy(true);
    const res = await apiPost("/api/tenant/parties/merge", { keepId: keep.id, mergeId: drop.id });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(`Merged into ${keep.legalName}`);
    setMerge(null);
    setPairs((ps) => ps.filter((p) => ![p.a.id, p.b.id].includes(drop.id)));
    router.refresh();
  }

  async function dismiss(pair: Suggestion) {
    const res = await apiPost("/api/tenant/parties/duplicates/dismiss", { aId: pair.a.id, bId: pair.b.id });
    if (res.error) return toast.error(res.error.message);
    setPairs((ps) => ps.filter((p) => p !== pair));
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <Tabs defaultValue="all">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <TabsList>
          <TabsTrigger value="all">All ({total})</TabsTrigger>
          <TabsTrigger value="duplicates">Possible duplicates ({pairs.length})</TabsTrigger>
        </TabsList>
        {canManage && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => runBackfill(true)}>
            Bring in records
          </Button>
        )}
      </div>

      <TabsContent value="all">
        <div className="mb-3 flex flex-wrap gap-2">
          <Input className="max-w-xs" placeholder="Search name, TIN, phone or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search counterparties" />
          <Select value={role} onValueChange={(v) => { setRole(v as Role | "ALL"); setPage(1); }}>
            <SelectTrigger className="w-48" aria-label="Filter by role"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All roles</SelectItem>
              {ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABEL[r]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Roles</th>
                <th className="px-3 py-2 font-medium">TIN / RC</th>
                <th className="px-3 py-2 font-medium">Phone</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className={loading ? "opacity-60" : undefined}>
              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">
                    {q || role !== "ALL" ? "No counterparty matches." : canManage ? "No counterparties yet. Use “Bring in records” to create them from your customers, clients, suppliers, transporters and organizations." : "No counterparties yet."}
                  </td>
                </tr>
              )}
              {items.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="px-3 py-2">
                    <Link href={`/admin/fleet/parties/${p.id}`} className="font-medium hover:underline">{p.legalName}</Link>
                    {p.tradingName && <div className="text-xs text-muted-foreground">Trading as {p.tradingName}</div>}
                  </td>
                  <td className="px-3 py-2"><RoleBadges roles={p.roles} /></td>
                  <td className="px-3 py-2 tabular-nums">{[p.tin, p.rcNumber].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{p.phone ?? "—"}</td>
                  <td className="px-3 py-2">{p.status === "ACTIVE" ? "Active" : p.status === "INACTIVE" ? "Inactive" : "Merged"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-end gap-2 text-sm">
            <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((n) => n - 1)}>Previous</Button>
            <span className="tabular-nums">Page {page} of {pages}</span>
            <Button variant="outline" size="sm" disabled={page >= pages || loading} onClick={() => setPage((n) => n + 1)}>Next</Button>
          </div>
        )}
      </TabsContent>

      <TabsContent value="duplicates">
        <p className="mb-3 text-sm text-muted-foreground">
          These look like the same business. Merging keeps one record, moves the other&apos;s roles and ledger history to it, and changes no balances or legacy records.
        </p>
        {pairs.length === 0 && <div className="rounded-lg border px-3 py-8 text-center text-sm text-muted-foreground">No possible duplicates.</div>}
        <ul className="space-y-3">
          {pairs.map((pair) => (
            <li key={`${pair.a.id}-${pair.b.id}`} className="rounded-lg border p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium tabular-nums">{pair.score}% match</span>
                {pair.reasons.map((r) => <Badge key={r.code} variant="secondary">{r.label}</Badge>)}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[pair.a, pair.b].map((s) => (
                  <div key={s.id} className="rounded-md bg-muted/40 p-2 text-sm">
                    <Link href={`/admin/fleet/parties/${s.id}`} className="font-medium hover:underline">{s.legalName}</Link>
                    <div className="mt-1"><RoleBadges roles={s.roles} /></div>
                    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-muted-foreground">
                      {s.tin && <><dt>TIN</dt><dd>{s.tin}</dd></>}
                      {s.rcNumber && <><dt>RC</dt><dd>{s.rcNumber}</dd></>}
                      {s.phone && <><dt>Phone</dt><dd>{s.phone}</dd></>}
                      {s.email && <><dt>Email</dt><dd>{s.email}</dd></>}
                    </dl>
                  </div>
                ))}
              </div>
              {canManage && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setMerge({ pair, keep: "a" })}>Merge…</Button>
                  <Button size="sm" variant="ghost" onClick={() => dismiss(pair)}>Not the same</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </TabsContent>

      <Dialog open={!!merge} onOpenChange={(o) => !o && setMerge(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge counterparties</DialogTitle>
            <DialogDescription>Choose the record to keep. The other becomes part of it; its customer, supplier or other links and their ledger history move across.</DialogDescription>
          </DialogHeader>
          {merge && (
            <div className="space-y-2">
              {(["a", "b"] as const).map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-2 rounded-md border p-2 text-sm">
                  <input type="radio" name="keep" checked={merge.keep === k} onChange={() => setMerge({ ...merge, keep: k })} />
                  <span>Keep <strong>{merge.pair[k].legalName}</strong></span>
                </label>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setMerge(null)}>Cancel</Button>
            <Button disabled={busy} onClick={confirmMerge}>{busy ? "Merging…" : "Merge"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bring in records</DialogTitle>
            <DialogDescription>Creates one counterparty for each customer, client, organization, supplier and transporter that has none yet. Nothing is merged and no existing record changes.</DialogDescription>
          </DialogHeader>
          {preview && (
            preview.created === 0 ? (
              <p className="text-sm">Every record already has a counterparty.</p>
            ) : (
              <ul className="text-sm">
                {Object.entries(preview.bySource).map(([k, n]) => <li key={k} className="tabular-nums">{k}: {n}</li>)}
                <li className="mt-1 font-medium tabular-nums">{preview.created} to create</li>
              </ul>
            )
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>Close</Button>
            {preview && preview.created > 0 && <Button disabled={busy} onClick={() => runBackfill(false)}>{busy ? "Creating…" : "Create"}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}
