import Link from "next/link";
import { AlertTriangle, CircleAlert } from "lucide-react";
import type { BusinessHealth } from "@/lib/platform/business-metrics";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** CON-002: business and health tiles on the console overview. */

const nairaCompact = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", notation: "compact", maximumFractionDigits: 1 });
const naira = (kobo: string) => nairaCompact.format(Number(BigInt(kobo) / BigInt(100)));
const count = (n: number) => n.toLocaleString("en-NG");
const pct = (r: number | null) => (r === null ? "—" : `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%`);

type Status = { level: "warning" | "critical"; label: string } | null;

function Tile({ label, value, sub, status, href }: { label: string; value: string; sub: string; status?: Status; href?: string }) {
  const body = (
    <div className="flex h-full flex-col gap-1 rounded-lg border border-border p-4 transition-colors hover:bg-muted/40">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">{label}</p>
        {status ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-foreground">
            {status.level === "critical" ? (
              <CircleAlert className="size-3.5 text-red-600 dark:text-red-400" aria-hidden />
            ) : (
              <AlertTriangle className="size-3.5 text-amber-500" aria-hidden />
            )}
            {status.label}
          </span>
        ) : null}
      </div>
      <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground">{sub}</p>
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

export function BusinessHealthSection({ health: h }: { health: BusinessHealth }) {
  const outboxStatus: Status =
    h.outbox.dead > 0
      ? { level: "critical", label: `${count(h.outbox.dead)} failed` }
      : (h.outbox.oldestPendingMinutes ?? 0) > 10
        ? { level: "warning", label: "Backlog" }
        : null;
  return (
    <Card className="shadow-xs">
      <CardHeader className="px-6">
        <CardTitle className="text-base">Business health</CardTitle>
        {!h.billingOn ? (
          <p className="text-sm text-muted-foreground">Self-serve billing is off: revenue covers tenants already on paid plans.</p>
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-3 px-6 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Monthly recurring revenue" value={naira(h.mrrKobo)} sub={`ARR ${naira(h.arrKobo)} · ${count(h.payingSubscriptions)} paying`} href="/billing" />
        <Tile label="New trials" value={count(h.newTrials30d)} sub="Last 30 days" href="/subscriptions" />
        <Tile
          label="Trial to paid"
          value={pct(h.conversion.rate)}
          sub={h.conversion.cohort ? `${count(h.conversion.converted)} of ${count(h.conversion.cohort)} trials started 30–120 days ago` : "No finished trials yet"}
        />
        <Tile
          label="Churn"
          value={pct(h.churn30d.rate)}
          sub={`${count(h.churn30d.cancelled)} cancelled in the last 30 days`}
          status={h.churn30d.rate !== null && h.churn30d.rate > 0.05 ? { level: "warning", label: "Above 5%" } : null}
        />
        <Tile
          label="Past due"
          value={naira(h.pastDue.kobo)}
          sub={`${count(h.pastDue.invoices)} overdue invoice${h.pastDue.invoices === 1 ? "" : "s"}`}
          status={h.pastDue.invoices > 0 ? { level: "warning", label: "Follow up" } : null}
          href="/billing"
        />
        <Tile label="Active users" value={count(h.activeUsers.day)} sub={`Today · ${count(h.activeUsers.week)} in the last 7 days`} />
        <Tile
          label="Payment webhooks"
          value={count(h.webhookFailures)}
          sub={h.webhookFailures ? "Events waiting for review or retry" : "No failed events"}
          status={h.webhookFailures > 0 ? { level: "critical", label: "Needs review" } : null}
          href="/billing"
        />
        <Tile
          label="Background queue"
          value={count(h.outbox.pending)}
          sub={h.outbox.oldestPendingMinutes === null ? "Nothing waiting" : `Oldest waiting ${count(h.outbox.oldestPendingMinutes)} min`}
          status={outboxStatus}
          href="/health"
        />
      </CardContent>
    </Card>
  );
}
