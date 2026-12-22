import { AlertTriangle, CircleAlert, CircleCheck } from "lucide-react";
import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** DM-011: open findings from the nightly data-integrity job. */

const ROW_LIMIT = 200;
const when = (d: Date) => d.toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });

function ruleLabel(rule: string): { title: string; hint: string } {
  if (rule.startsWith("cross_tenant:")) {
    return { title: "Cross-tenant link", hint: `${rule.slice("cross_tenant:".length)} points at another tenant's record` };
  }
  switch (rule) {
    case "tank_negative_stock":
      return { title: "Negative tank stock", hint: "Book stock below zero" };
    case "tank_over_capacity":
      return { title: "Tank above capacity", hint: "Book stock above the tank's capacity" };
    case "transport_over_despatched":
      return { title: "Trip over-despatched", hint: "Deliveries add up to more than the truck carried" };
    case "tank_book_drift":
      return { title: "Tank book drift", hint: "Tank level differs from the sum of its stock movements" };
    case "trip_volume_unaccounted":
      return { title: "Trip litres unaccounted", hint: "A finished trip has litres with no drop, return or logged loss" };
    default:
      return { title: rule, hint: "" };
  }
}

function SeverityTag({ severity }: { severity: string }) {
  return severity === "critical" ? (
    <span className="inline-flex items-center gap-1 text-sm">
      <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />
      Critical
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-sm">
      <AlertTriangle className="size-4 text-amber-500" aria-hidden />
      Warning
    </span>
  );
}

function detailText(detail: unknown): string {
  if (!detail || typeof detail !== "object") return "";
  return Object.entries(detail as Record<string, unknown>)
    .map(([k, v]) => `${k}: ${typeof v === "number" ? v.toLocaleString("en-NG") : String(v)}`)
    .join(" · ");
}

export default async function IntegrityPage() {
  await requirePlatformPage(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);

  const [byRule, rows, lastRun] = await Promise.all([
    prisma.integrityFinding.groupBy({ by: ["rule", "severity"], where: { resolvedAt: null }, _count: { _all: true } }),
    prisma.integrityFinding.findMany({
      where: { resolvedAt: null },
      orderBy: [{ severity: "asc" }, { lastSeenAt: "desc" }],
      take: ROW_LIMIT,
    }),
    prisma.jobRun.findFirst({ where: { job: "integrity", finishedAt: { not: null } }, orderBy: { startedAt: "desc" } }),
  ]);
  const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((id): id is string => !!id))];
  const tenants = new Map(
    (await prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true } })).map((t) => [t.id, t]),
  );
  const open = byRule.reduce((n, r) => n + r._count._all, 0);
  const critical = byRule.filter((r) => r.severity === "critical").reduce((n, r) => n + r._count._all, 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Data integrity" />
      <p className="-mt-4 text-sm text-muted-foreground">
        Checked nightly at 02:30 (Lagos).{" "}
        {lastRun?.finishedAt
          ? `Last run ${when(lastRun.finishedAt)}${lastRun.ok === false ? " (failed: see error reports)" : ""}.`
          : "No run recorded yet."}{" "}
        A finding closes by itself once a later run no longer sees it.
      </p>

      {open === 0 ? (
        <Card className="shadow-xs">
          <CardContent className="flex items-center gap-3 px-6 py-8">
            <CircleCheck className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden />
            <p className="text-sm">No open findings.</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-lg border border-border p-4">
              <p className="text-sm text-muted-foreground">Open findings</p>
              <p className="text-2xl font-semibold tabular-nums">{open.toLocaleString("en-NG")}</p>
              <p className="text-xs text-muted-foreground">{critical.toLocaleString("en-NG")} critical</p>
            </div>
            {byRule
              .sort((x, y) => y._count._all - x._count._all)
              .slice(0, 3)
              .map((r) => (
                <div key={r.rule} className="rounded-lg border border-border p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm text-muted-foreground">{ruleLabel(r.rule).title}</p>
                    <SeverityTag severity={r.severity} />
                  </div>
                  <p className="text-2xl font-semibold tabular-nums">{r._count._all.toLocaleString("en-NG")}</p>
                  <p className="truncate text-xs text-muted-foreground" title={ruleLabel(r.rule).hint}>{ruleLabel(r.rule).hint}</p>
                </div>
              ))}
          </div>

          <Card className="py-0 shadow-xs">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Severity</TableHead>
                  <TableHead>Check</TableHead>
                  <TableHead>Tenant</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>First seen</TableHead>
                  <TableHead>Last seen</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const label = ruleLabel(r.rule);
                  const tenant = r.tenantId ? tenants.get(r.tenantId) : null;
                  return (
                    <TableRow key={r.id}>
                      <TableCell><SeverityTag severity={r.severity} /></TableCell>
                      <TableCell>
                        <p className="font-medium">{label.title}</p>
                        <p className="text-xs text-muted-foreground">{label.hint}</p>
                      </TableCell>
                      <TableCell>{tenant ? <a className="underline-offset-2 hover:underline" href={`/tenants/${tenant.id}`}>{tenant.name}</a> : "—"}</TableCell>
                      <TableCell>
                        <p className="font-mono text-xs">{r.subjectType} {r.subjectId}</p>
                        <p className="text-xs text-muted-foreground">{detailText(r.detail)}</p>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{when(r.firstSeenAt)}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{when(r.lastSeenAt)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {open > rows.length ? (
              <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
                Showing {rows.length} of {open.toLocaleString("en-NG")}: critical first, then the most recently seen.
              </p>
            ) : null}
          </Card>
        </>
      )}
    </div>
  );
}
