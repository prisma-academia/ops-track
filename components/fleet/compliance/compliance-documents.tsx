"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CircleAlert, CircleCheck, FileText, Plus, Trash2 } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfirm } from "@/components/ds";

/** FLT-007: compliance documents on a truck or driver page. */

type Doc = {
  id: string;
  type: string;
  number: string | null;
  issuedAt: string | null;
  expiresAt: string;
  fileUrl: string | null;
  notes: string | null;
  status: "valid" | "expiring" | "expired";
  daysLeft: number;
  blocking: boolean;
};

const LABEL: Record<string, string> = {
  DRIVER_LICENCE: "Driver's licence",
  TRUCK_INSURANCE: "Insurance",
  TRUCK_ROADWORTHINESS: "Road-worthiness",
  TRUCK_PERMIT: "Permit",
  OTHER: "Other document",
};
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-NG", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

function Status({ doc }: { doc: Doc }) {
  if (doc.status === "expired") {
    return (
      <span className="inline-flex items-center gap-1 text-sm">
        <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />
        Expired{doc.blocking ? ": blocks dispatch" : ""}
      </span>
    );
  }
  if (doc.status === "expiring") {
    return (
      <span className="inline-flex items-center gap-1 text-sm">
        <AlertTriangle className="size-4 text-amber-500" aria-hidden />
        {doc.daysLeft === 0 ? "Expires today" : `${doc.daysLeft} day${doc.daysLeft === 1 ? "" : "s"} left`}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-sm">
      <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
      Valid
    </span>
  );
}

export function ComplianceDocuments({ truckId, driverId, canWrite }: { truckId?: string; driverId?: string; canWrite: boolean }) {
  const types = truckId ? ["TRUCK_INSURANCE", "TRUCK_ROADWORTHINESS", "TRUCK_PERMIT", "OTHER"] : ["DRIVER_LICENCE", "OTHER"];
  const query = truckId ? `truckId=${truckId}` : `driverId=${driverId}`;
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [renewing, setRenewing] = useState<string | null>(null);
  const [form, setForm] = useState({ type: types[0], number: "", expiresAt: "", file: null as File | null });
  const [renewDate, setRenewDate] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Doc[]>(`/api/tenant/fleet/compliance-documents?${query}`);
    if (res.error) setError(res.error.message);
    else setDocs(res.data ?? []);
  }, [query]);

  useEffect(() => {
    let live = true;
    void apiGet<Doc[]>(`/api/tenant/fleet/compliance-documents?${query}`).then((res) => {
      if (!live) return;
      if (res.error) setError(res.error.message);
      else setDocs(res.data ?? []);
    });
    return () => {
      live = false;
    };
  }, [query]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    let fileUrl: string | null = null;
    if (form.file) {
      const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", form.file);
      if (!up.ok) {
        setPending(false);
        setError(up.message);
        return;
      }
      fileUrl = up.publicUrl;
    }
    const res = await apiPost("/api/tenant/fleet/compliance-documents", {
      type: form.type,
      ...(truckId ? { truckId } : { driverId }),
      number: form.number || null,
      expiresAt: form.expiresAt,
      fileUrl,
    });
    setPending(false);
    if (res.error) return setError(res.error.message);
    setAdding(false);
    setForm({ type: types[0], number: "", expiresAt: "", file: null });
    await load();
  }

  async function renew(id: string) {
    setPending(true);
    setError(null);
    const res = await apiPatch(`/api/tenant/fleet/compliance-documents/${id}`, { expiresAt: renewDate });
    setPending(false);
    if (res.error) return setError(res.error.message);
    setRenewing(null);
    setRenewDate("");
    await load();
  }

  async function remove(id: string) {
    if (!(await confirm({ title: "Remove this document?", confirmLabel: "Remove document", destructive: true }))) return;
    const res = await apiDelete(`/api/tenant/fleet/compliance-documents/${id}`);
    if (res.error) return setError(res.error.message);
    await load();
  }

  return (
    <Card>
      {confirmDialog}
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="text-base">Compliance documents</CardTitle>
          <CardDescription>
            An expired {truckId ? "insurance or road-worthiness certificate" : "licence"} stops this {truckId ? "truck" : "driver"} being dispatched.
            Owners and fleet managers are alerted 30, 14 and 7 days before expiry.
          </CardDescription>
        </div>
        {canWrite && !adding ? (
          <Button size="sm" variant="outline" className="gap-2" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden /> Add
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {adding ? (
          <form onSubmit={add} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="doc-type">Type</Label>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v }))}>
                <SelectTrigger id="doc-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {types.map((t) => (
                    <SelectItem key={t} value={t}>
                      {LABEL[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="doc-number">Number (optional)</Label>
              <Input id="doc-number" value={form.number} onChange={(e) => setForm((f) => ({ ...f, number: e.target.value }))} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="doc-expiry">Expiry date</Label>
              <Input id="doc-expiry" type="date" required value={form.expiresAt} onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="doc-file">Scan or photo (optional)</Label>
              <Input id="doc-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setForm((f) => ({ ...f, file: e.target.files?.[0] ?? null }))} />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" size="sm" disabled={pending || !form.expiresAt}>
                {pending ? "Saving…" : "Save document"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        {docs === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : docs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents yet.{canWrite ? " Add the licence, insurance and road-worthiness certificates to track their expiry." : ""}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    {LABEL[d.type] ?? d.type}
                    {d.number ? <span className="ml-2 font-mono text-xs text-muted-foreground">{d.number}</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Expires {fmt(d.expiresAt)}
                    {d.fileUrl ? (
                      <>
                        {" · "}
                        <a href={d.fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                          <FileText className="size-3" aria-hidden /> View file
                        </a>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Status doc={d} />
                  {canWrite ? (
                    renewing === d.id ? (
                      <span className="flex items-center gap-2">
                        <Input type="date" aria-label="New expiry date" className="h-8 w-40" value={renewDate} onChange={(e) => setRenewDate(e.target.value)} />
                        <Button size="sm" disabled={pending || !renewDate} onClick={() => void renew(d.id)}>
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRenewing(null)}>
                          Cancel
                        </Button>
                      </span>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setRenewing(d.id)}>
                          Renew
                        </Button>
                        <Button size="icon" variant="ghost" aria-label={`Remove ${LABEL[d.type] ?? "document"}`} onClick={() => void remove(d.id)}>
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      </>
                    )
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
