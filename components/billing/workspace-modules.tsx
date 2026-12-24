"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type ModuleView = { module: "STATION" | "FLEET"; label: string; state: "on" | "available" | "locked"; inPlan: boolean; switchedOn: boolean };

const WHAT: Record<ModuleView["module"], string> = {
  STATION: "Forecourt sales, shifts, tanks, deliveries and station finance.",
  FLEET: "Trucks, drivers, orders, transports and partner organisations.",
};

/**
 * Q21: the owner switches on the modules the plan includes. A module the plan
 * doesn't include shows as locked with a link to choose a plan in Billing.
 * Used on Billing (id="modules", where the nav's locked items point) and in
 * Settings.
 */
export function WorkspaceModules({ showPlansLink = false }: { showPlansLink?: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [modules, setModules] = useState<ModuleView[] | null>(null);
  const [canEnable, setCanEnable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiGet<{ modules: ModuleView[]; canEnable: boolean }>("/api/tenant/workspace/modules").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setModules(r.data?.modules ?? []);
      setCanEnable(!!r.data?.canEnable);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function enable(m: ModuleView) {
    const ok = await confirm({
      title: `Turn on ${m.label}?`,
      description: `${WHAT[m.module]} Your plan includes it, so there is no extra charge. Your team sees the ${m.label} pages once their roles allow it. Only OpsTrack support can turn a module off again.`,
      confirmLabel: `Turn on ${m.label}`,
    });
    if (!ok) return;
    setBusy(m.module);
    const r = await apiPost<{ modules: ModuleView[]; changed: boolean }>("/api/tenant/workspace/modules", { module: m.module });
    setBusy(null);
    if (r.error) return void toast.error(r.error.message);
    setModules(r.data?.modules ?? modules);
    toast.success(r.data?.changed ? `${m.label} is on.` : `${m.label} was already on.`);
    router.refresh(); // the lenses pick up the new module
  }

  return (
    <Card id="modules">
      {confirmDialog}
      <CardHeader>
        <CardTitle className="text-lg">Modules</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {modules === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          modules.map((m) => (
            <div key={m.module} className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {m.state === "locked" ? <Lock className="size-3.5 text-muted-foreground" aria-hidden /> : null}
                  {m.label}
                  {m.state === "on" ? <Badge variant="secondary">On</Badge> : m.state === "available" ? <Badge variant="outline">Included, off</Badge> : <Badge variant="outline">Not in your plan</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">{WHAT[m.module]}</p>
              </div>
              {m.state === "available" && canEnable ? (
                <Button size="sm" onClick={() => void enable(m)} disabled={busy !== null}>
                  {busy === m.module ? "Turning on…" : `Turn on ${m.label}`}
                </Button>
              ) : m.state === "locked" && canEnable ? (
                showPlansLink ? (
                  <Link href={`/admin/workspace/billing?upsell=${m.module}#plans-h`} className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>
                    See plans with {m.label}
                  </Link>
                ) : (
                  <a href="#plans-h" className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>
                    See plans with {m.label}
                  </a>
                )
              ) : m.state !== "on" && !canEnable ? (
                <span className="text-xs text-muted-foreground">Ask the workspace owner</span>
              ) : null}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
