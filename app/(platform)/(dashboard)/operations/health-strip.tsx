"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Health = { database: boolean; s3: boolean; smtp: boolean; redis: boolean; whatsapp?: boolean | null; yusr?: boolean | null };

const LABELS: { key: keyof Health; label: string }[] = [
  { key: "database", label: "Database" },
  { key: "s3", label: "Object storage" },
  { key: "smtp", label: "E-mail" },
  { key: "redis", label: "Cache" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "yusr", label: "Payments (Yusr)" },
];

async function check(): Promise<Health | string> {
  try {
    const res = await fetch("/api/platform/health", { credentials: "same-origin" });
    if (!res.ok) return "Could not check system health.";
    return (await res.json()) as Health;
  } catch {
    return "Could not check system health.";
  }
}

/** CON-011: the System health checks as one row on the Operations page (details stay on System health). */
export function HealthStrip() {
  const [data, setData] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const apply = useCallback((r: Health | string) => {
    if (typeof r === "string") setError(r);
    else {
      setData(r);
      setError(null);
    }
    setBusy(false);
  }, []);
  useEffect(() => {
    let alive = true;
    void check().then((r) => alive && apply(r));
    return () => {
      alive = false;
    };
  }, [apply]);
  const load = async () => {
    setBusy(true);
    apply(await check());
  };

  return (
    <section aria-label="System health" className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
      <span className="mr-1 text-sm font-medium">System health</span>
      {error && <span className="text-sm text-destructive">{error}</span>}
      {!data && !error && <span className="text-sm text-muted-foreground">Checking…</span>}
      {data &&
        LABELS.map(({ key, label }) => {
          const v = data[key];
          if (v === null || v === undefined) return <Badge key={key} variant="outline" className="text-muted-foreground">{label}: not set up</Badge>;
          return <Badge key={key} variant={v ? "secondary" : "destructive"}>{label}: {v ? "OK" : "down"}</Badge>;
        })}
      <span className="ml-auto flex gap-2">
        <Button size="sm" variant="ghost" onClick={() => void load()} disabled={busy}>{busy ? "Checking…" : "Check again"}</Button>
        <Button asChild size="sm" variant="outline"><Link href="/health">Details</Link></Button>
      </span>
    </section>
  );
}
