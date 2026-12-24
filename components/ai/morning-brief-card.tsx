"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Narrative = { headline: string; highlights: string[]; watchouts: string[]; actions: string[] };
export type BriefView = { forDate: string; source: string; narrative: unknown; createdAt: string } | null;

/** AX-1 morning brief. Numbers come from the stored facts; AI (when on) only words them. */
export function MorningBriefCard({ initial, canRebuild }: { initial: BriefView; canRebuild: boolean }) {
  const [brief, setBrief] = useState<BriefView>(initial);
  const [busy, setBusy] = useState(false);

  async function rebuild() {
    setBusy(true);
    const r = await apiPost<{ outcome: { status: string }; brief: BriefView }>("/api/tenant/ai/brief", {});
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    if (r.data?.outcome.status === "skipped_no_activity") return toast.info("No activity was recorded yesterday, so there is nothing to brief.");
    setBrief(r.data?.brief ?? null);
    toast.success("Brief updated.");
  }

  if (!brief && !canRebuild) return null;
  const n = (brief?.narrative ?? null) as Narrative | null;

  return (
    <Card aria-labelledby="morning-brief-title">
      <CardHeader>
        <div>
          <CardTitle id="morning-brief-title" className="text-base">
            Morning brief{brief ? <span className="text-muted-foreground font-normal"> · {brief.forDate}</span> : null}
          </CardTitle>
          {brief?.source === "ai" ? (
            <p className="text-xs text-muted-foreground mt-1">
              <Badge variant="secondary" className="mr-1">AI</Badge>
              Written by AI from your recorded figures. Every number is checked against your records.
            </p>
          ) : null}
        </div>
        {canRebuild ? (
          <CardAction>
            <Button size="sm" variant="outline" onClick={rebuild} disabled={busy} aria-busy={busy}>
              {busy ? "Building…" : brief ? "Refresh" : "Build yesterday's brief"}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {n ? (
          <>
            <p className="font-medium">{n.headline}</p>
            <div className="grid gap-4 md:grid-cols-3">
              <BriefList title="Highlights" items={n.highlights} empty="Nothing to highlight." />
              <BriefList title="Watch out" items={n.watchouts} empty="No risks flagged." tone="warn" />
              <BriefList title="Today" items={n.actions} empty="No actions needed." />
            </div>
          </>
        ) : (
          <p className="text-muted-foreground">Your first brief appears the morning after you record sales or deliveries.</p>
        )}
      </CardContent>
    </Card>
  );
}

function BriefList({ title, items, empty, tone }: { title: string; items: string[]; empty: string; tone?: "warn" }) {
  return (
    <section>
      <h3 className={`text-xs font-semibold uppercase tracking-wide mb-1 ${tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{title}</h3>
      {items.length ? (
        <ul className="list-disc pl-4 space-y-1">
          {items.map((i, k) => (
            <li key={k}>{i}</li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
