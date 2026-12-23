"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import type { LegalStatus } from "@/lib/legal/acceptance-shared";

/**
 * CON-014: asks the workspace owner to accept new versions of the terms,
 * privacy notice and DPA once they are in force. Other users see nothing.
 */
export function LegalAcceptanceBanner() {
  const [status, setStatus] = useState<LegalStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<LegalStatus>("/api/tenant/legal").then((res) => {
      if (live && !res.error && res.data) setStatus(res.data);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!status?.canAccept || status.pending === 0) return null;
  const pending = status.items.filter((i) => !i.accepted && !i.upcoming);

  async function acceptAll() {
    setBusy(true);
    setError(null);
    let latest: LegalStatus | null = null;
    for (const item of pending) {
      const res = await apiPost<{ status: LegalStatus }>("/api/tenant/legal/accept", { document: item.document, version: item.version });
      if (res.error) {
        setError(res.error.message);
        break;
      }
      latest = res.data?.status ?? latest;
    }
    setBusy(false);
    if (latest) setStatus(latest);
  }

  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-md border border-border bg-muted/50 p-3 text-sm">
      <FileText className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Updated legal documents</p>
        <p className="text-muted-foreground">Please review and accept these for your workspace:</p>
        <ul className="mt-1 list-disc pl-5">
          {pending.map((i) => (
            <li key={i.document}>
              {i.url ? (
                <a href={i.url} target="_blank" rel="noreferrer" className="font-medium underline-offset-2 hover:underline">
                  {i.label}
                </a>
              ) : (
                <span className="font-medium">{i.label}</span>
              )}{" "}
              <span className="text-muted-foreground">
                version {i.version}, in force from {i.effectiveFrom}
                {i.note ? ` (${i.note})` : ""}
              </span>
            </li>
          ))}
        </ul>
        {error ? (
          <p role="alert" className="mt-1 text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="button" size="sm" onClick={acceptAll} disabled={busy}>
        {busy ? "Saving…" : pending.length > 1 ? "Accept all" : "Accept"}
      </Button>
    </div>
  );
}
