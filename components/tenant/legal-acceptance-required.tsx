"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import type { LegalStatus, LegalStatusItem } from "@/lib/legal/acceptance-shared";

/** CON-014 / Q28: accept every pending version, one call each; returns the latest status or the first error. */
export async function acceptPendingLegal(pending: readonly LegalStatusItem[]): Promise<{ status: LegalStatus | null; error: string | null }> {
  let latest: LegalStatus | null = null;
  for (const item of pending) {
    const res = await apiPost<{ status: LegalStatus }>("/api/tenant/legal/accept", { document: item.document, version: item.version });
    if (res.error) return { status: latest, error: res.error.message };
    latest = res.data?.status ?? latest;
  }
  return { status: latest, error: null };
}

/** The documents waiting for acceptance, with links and dates. */
export function PendingLegalList({ pending }: { pending: readonly LegalStatusItem[] }) {
  return (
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
  );
}

/**
 * Q28: shown instead of billing or settings once a legal version has been in
 * force for 30 days without the owner accepting it. Accepting reloads the page.
 */
export function LegalAcceptanceRequired({ status, area }: { status: LegalStatus; area: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = status.items.filter((i) => !i.accepted && !i.upcoming);

  async function acceptAll() {
    setBusy(true);
    setError(null);
    const r = await acceptPendingLegal(pending);
    setBusy(false);
    if (r.error) return setError(r.error);
    router.refresh();
  }

  return (
    <div className="mx-auto w-full max-w-2xl py-8">
      <section aria-labelledby="legal-required-title" className="rounded-lg border border-border bg-card p-6 text-sm shadow-xs">
        <div className="flex items-start gap-3">
          <FileText className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 space-y-3">
            <h1 id="legal-required-title" className="text-lg font-semibold">
              Accept the updated documents to open {area}
            </h1>
            <p className="text-muted-foreground">
              These have been in force for more than 30 days. As the workspace owner, please review and accept them. The rest of your workspace keeps working as before.
            </p>
            <PendingLegalList pending={pending} />
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
            <Button type="button" onClick={acceptAll} disabled={busy}>
              {busy ? "Saving…" : pending.length > 1 ? "Accept all and continue" : "Accept and continue"}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
