import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { canReadBrief, latestBrief } from "@/lib/ai/tenant-api";
import { tasksFor, type Task } from "@/lib/tasks/inbox";
import { formatDateTime } from "@/lib/format";
import { MorningBriefCard } from "@/components/ai/morning-brief-card";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const metadata = { title: "Today" };

const TONE: Record<Task["tone"], { ring: string; badge: string; label: string }> = {
  critical: { ring: "border-destructive/50", badge: "border-destructive/40 text-destructive", label: "Act now" },
  warning: { ring: "border-amber-500/40", badge: "border-amber-500/40 text-amber-700 dark:text-amber-300", label: "Waiting" },
  normal: { ring: "border-border", badge: "", label: "When you can" },
};

function greeting(hour: number) {
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** UX-004: what needs this person today, across stations, money and clients. */
export default async function TodayPage() {
  const actor = await requireTenantPage();
  const orgId = await resolveActiveOrgId(actor);
  const showBrief = canReadBrief(actor);
  const [tasks, brief, me, policy] = await Promise.all([
    tasksFor(actor, { orgId, modules: actor.activeModules ?? [] }),
    showBrief ? latestBrief(actor.tenantId) : Promise.resolve(null),
    prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { firstName: true } }),
    getTenantPolicy(actor.tenantId),
  ]);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: policy.timezone }).format(new Date()));
  const total = tasks.reduce((n, t) => n + t.count, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <PageHeader title={`${greeting(hour)}${me?.firstName ? `, ${me.firstName}` : ""}`} />
        <p className="-mt-4 text-sm text-muted-foreground">{tasks.length ? `${total} thing${total === 1 ? "" : "s"} waiting on you, most urgent first.` : "Nothing is waiting on you right now."}</p>
      </div>
      {showBrief ? <MorningBriefCard initial={brief} canRebuild={actor.isOwner} /> : null}
      <section aria-labelledby="tasks-h" className="flex flex-col gap-3">
        <h2 id="tasks-h" className="sr-only">Your tasks</h2>
        {tasks.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {tasks.map((t) => (
              <li key={t.key}>
                <Link href={t.href} className={cn("flex h-full items-start justify-between gap-4 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TONE[t.tone].ring)}>
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">{t.title}</span>
                    <span className="text-sm text-muted-foreground">{t.detail}</span>
                    {t.since ? <span className="text-xs text-muted-foreground">Oldest since {formatDateTime(t.since, policy.timezone)}</span> : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className="text-2xl font-semibold tabular-nums">{t.count}</span>
                    <Badge variant="outline" className={TONE[t.tone].badge}>{TONE[t.tone].label}</Badge>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            All clear. New exceptions, days to review, price changes and client requests will show up here.
          </div>
        )}
      </section>
    </div>
  );
}
