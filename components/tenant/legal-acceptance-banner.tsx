"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { apiGet } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import type { LegalStatus } from "@/lib/legal/acceptance-shared";
import { acceptPendingLegal, PendingLegalList } from "./legal-acceptance-required";

/**
 * CON-014: asks the workspace owner to accept new versions of the terms,
 * privacy notice and DPA once they are in force. Other users see nothing.
 * Q28: the banner says by when; after that billing and settings wait for
 * acceptance (components/tenant/legal-acceptance-gate.tsx).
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
    const r = await acceptPendingLegal(pending);
    setBusy(false);
    if (r.error) setError(r.error);
    if (r.status) setStatus(r.status);
  }

  return (
    <div
      role="status"
      className={`mb-4 flex items-start gap-3 rounded-md border p-3 text-sm ${status.blocking ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-50" : "border-border bg-muted/50"}`}
    >
      <FileText className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Updated legal documents</p>
        <p className={status.blocking ? undefined : "text-muted-foreground"}>
          {status.blocking
            ? "Billing and settings are closed until you accept these for your workspace:"
            : status.requiredFrom
              ? `Please review and accept these for your workspace by ${status.requiredFrom}. After that, billing and settings open only once they are accepted:`
              : "Please review and accept these for your workspace:"}
        </p>
        <PendingLegalList pending={pending} />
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
