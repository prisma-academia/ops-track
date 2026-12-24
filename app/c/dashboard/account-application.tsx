"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";
import { Card } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Kyc = { accountStage: string; stageReason: string | null; kycDocuments: Array<{ id: string; type: string; number: string | null }>; missing: string[] };
const DOCS: Array<{ type: string; label: string; numberLabel?: string }> = [
  { type: "CAC_CERTIFICATE", label: "CAC certificate", numberLabel: "RC number" },
  { type: "TIN", label: "Tax ID (TIN) certificate", numberLabel: "TIN" },
  { type: "DIRECTOR_ID", label: "A director's ID (NIN slip, passport or driver's licence)" },
];

/** COM-001: the client's application until the station approves it. */
export function AccountApplication({ tenantName }: { tenantName: string }) {
  const [kyc, setKyc] = useState<Kyc | null>(null);
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await apiGet<Kyc>("/api/client/kyc");
    if (res.data) setKyc(res.data);
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  if (!kyc || kyc.accountStage === "ACTIVE") return null;

  async function upload(type: string, file: File | undefined) {
    if (!file) return;
    setBusy(type);
    const up = await uploadThroughServer("/api/client/kyc/upload", file);
    if (!up.ok) { setBusy(null); toast.error(up.message); return; }
    const res = await apiPost("/api/client/kyc", { type, key: up.key, number: numbers[type] || undefined });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success("Document added");
    void load();
  }
  async function submit() {
    setBusy("submit");
    const res = await apiPost("/api/client/kyc/submit", {});
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success("Sent for review");
    void load();
  }

  const stage = kyc.accountStage;
  return (
    <Card>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">Your account application</h2>
          <Badge variant="outline">{stage === "APPLIED" ? "Add your documents" : stage === "UNDER_REVIEW" ? `${tenantName} is reviewing` : stage === "DECLINED" ? "Declined" : "Closed"}</Badge>
        </div>
        {stage === "APPLIED" ? (
          <>
            <p className="text-sm text-muted-foreground">Upload these so {tenantName} can open your account. Photos or PDFs, up to 8 MB each. You can fuel once the account is approved.</p>
            <ul className="flex flex-col gap-4">
              {DOCS.map((d) => {
                const have = kyc.kycDocuments.some((k) => k.type === d.type);
                return (
                  <li key={d.type} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{d.label}</span>
                      {have ? <Badge>Added</Badge> : <Badge variant="outline">Needed</Badge>}
                    </div>
                    {d.numberLabel ? (
                      <div className="space-y-1">
                        <Label htmlFor={`n-${d.type}`}>{d.numberLabel}</Label>
                        <Input id={`n-${d.type}`} value={numbers[d.type] ?? ""} onChange={(e) => setNumbers({ ...numbers, [d.type]: e.target.value })} />
                      </div>
                    ) : null}
                    <Label htmlFor={`f-${d.type}`} className="sr-only">Upload {d.label}</Label>
                    <input id={`f-${d.type}`} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy !== null} onChange={(e) => upload(d.type, e.target.files?.[0])} className="text-sm" />
                  </li>
                );
              })}
            </ul>
            <div>
              <Button disabled={busy !== null || kyc.missing.length > 0} onClick={submit}>{busy === "submit" ? "Sending…" : "Submit for review"}</Button>
            </div>
          </>
        ) : stage === "UNDER_REVIEW" ? (
          <p className="text-sm text-muted-foreground">{`Thanks. ${tenantName} will check your documents and set your account terms. You'll be able to fuel once it's approved.`}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{kyc.stageReason ? `Reason: ${kyc.stageReason}. ` : ""}Contact {tenantName} if you think this is a mistake.</p>
        )}
      </div>
    </Card>
  );
}
