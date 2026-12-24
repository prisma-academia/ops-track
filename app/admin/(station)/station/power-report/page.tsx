import type { Metadata } from "next";
import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { DomainError } from "@/lib/api/domain-error";
import { generatorMonthlyReport } from "@/lib/station/generators";
import { monthChangePct, previousMonth } from "@/lib/station/generator-math";
import { PageHeader } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Litres, Money } from "@/components/ds";

export const metadata: Metadata = { title: "Generator & power" };

type Report = Awaited<ReturnType<typeof generatorMonthlyReport>>;

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * STN-013 (`todov1/13` S8): the monthly generator and power report. Hours,
 * grid-outage hours, fuel put in and its cost, litres per hour against the
 * expected burn, and power cost per litre of fuel sold, per station and
 * generator. With expenses access, generator-fuel expenses are set beside the
 * logged refuels so fuel paid for but never logged stands out.
 */
export default async function PowerReportPage({ searchParams }: { searchParams: Promise<{ month?: string; stationId?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
  const sp = await searchParams;
  const orgId = await resolveActiveOrgId(actor);
  const month = sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : undefined;

  let report: Report | null = null;
  let prior: Report | null = null;
  let error: string | null = null;
  try {
    report = await generatorMonthlyReport(actor, { month, stationId: sp.stationId || null, orgId });
    // STN-013: the month before, for the comparison under each figure.
    prior = await generatorMonthlyReport(actor, { month: previousMonth(report.month), stationId: sp.stationId || null, orgId });
  } catch (e) {
    if (e instanceof DomainError) error = e.message;
    else throw e;
  }
  const vs = (pick: (r: Report) => number | null, lowerIsBetter = true) =>
    report && prior ? { pct: monthChangePct(pick(report), pick(prior)), lowerIsBetter, month: monthLabel(prior.month) } : null;
  const csv = report ? `/api/tenant/generators/report?format=csv&month=${report.month}${sp.stationId ? `&stationId=${encodeURIComponent(sp.stationId)}` : ""}` : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Generator & power" />
      <p className="text-sm text-muted-foreground">
        What running the generators cost each station in a month: hours run (and how many in grid outages), fuel put in, litres per hour against what each
        generator should burn, and the power cost on every litre of fuel sold. Runs, refuels and meter readings are logged on each station&apos;s page.
      </p>

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Report month">
        <label className="grid gap-1 text-sm">
          <span>Month</span>
          <Input type="month" name="month" defaultValue={report?.month ?? month ?? ""} className="w-44" />
        </label>
        {sp.stationId ? <input type="hidden" name="stationId" value={sp.stationId} /> : null}
        <Button type="submit">Show</Button>
        {sp.stationId ? (
          <Button variant="ghost" asChild>
            <Link href={`/admin/station/power-report${report ? `?month=${report.month}` : ""}`}>All stations</Link>
          </Button>
        ) : null}
        {csv ? (
          <Button variant="outline" asChild>
            <a href={csv}>Download CSV</a>
          </Button>
        ) : null}
      </form>

      {error ? <ErrorState title="Can't show this report" description={error} /> : null}

      {report ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Stat label="Hours run" change={vs((r) => r.totals.hours)}>{report.totals.hours.toLocaleString("en-NG")}</Stat>
            <Stat label="In grid outages" change={vs((r) => r.totals.outageHours)}>{report.totals.outageHours.toLocaleString("en-NG")} h</Stat>
            <Stat label="Fuel put in" change={vs((r) => r.totals.litres)}>
              <Litres value={report.totals.litres} decimals={0} />
            </Stat>
            <Stat label="Power cost" change={vs((r) => r.totals.cost)}>
              <Money value={report.totals.cost} decimals={0} />
            </Stat>
            <Stat label="Per litre sold" change={vs((r) => r.totals.costPerLitreSold)}>{report.totals.costPerLitreSold === null ? "—" : <Money value={report.totals.costPerLitreSold} decimals={2} />}</Stat>
          </dl>
          <p className="text-xs text-muted-foreground">
            {monthLabel(report.month)} ({report.from} to {report.to}, {report.timezone}). Litres per hour is fuel put in over hours run in the month, so a
            refuel late in the month counts in full: compare months, not single days.
            {report.stationsWithoutGenerators.length && !sp.stationId ? ` No generators set up at: ${report.stationsWithoutGenerators.join(", ")}.` : ""}
          </p>

          {report.stations.length === 0 ? (
            <EmptyState title="No generators yet" description="Add a station's generators on its page (Stations → the station → Generators & power log) and log runs and refuels there." />
          ) : (
            <ul className="grid gap-4">
              {report.stations.map((s) => (
                <li key={s.stationId}>
                  <Card>
                    <CardHeader className="flex flex-row items-start justify-between gap-3">
                      <div>
                        <CardTitle className="text-base">{s.station}</CardTitle>
                        <p className="text-xs text-muted-foreground">
                          {s.totals.runs} run{s.totals.runs === 1 ? "" : "s"}, {s.totals.hours} h ({s.totals.outageHours} h on {s.totals.outageDays} outage day{s.totals.outageDays === 1 ? "" : "s"}) ·{" "}
                          <Litres value={s.totals.litresSold} decimals={0} /> of fuel sold
                          {s.totals.costPerLitreSold !== null ? <> · <Money value={s.totals.costPerLitreSold} decimals={2} /> power cost per litre sold</> : null}
                        </p>
                      </div>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/admin/station/stations/${s.stationId}`}>Power log</Link>
                      </Button>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {s.generators.length ? (
                        <div className="overflow-x-auto rounded-md border border-border">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-left text-muted-foreground">
                                <th className="p-2 font-medium">Generator</th>
                                <th className="p-2 text-right font-medium">Runs</th>
                                <th className="p-2 text-right font-medium">Hours</th>
                                <th className="p-2 text-right font-medium">Outage h</th>
                                <th className="p-2 text-right font-medium">Fuel</th>
                                <th className="p-2 text-right font-medium">Cost</th>
                                <th className="p-2 text-right font-medium">L/h</th>
                                <th className="p-2 text-right font-medium">Cost/h</th>
                                <th className="p-2 font-medium">Flags</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {s.generators.map((g) => (
                                <tr key={g.generatorId}>
                                  <td className="p-2">
                                    {g.name}
                                    {g.status === "RETIRED" ? <span className="block text-xs text-muted-foreground">Retired</span> : null}
                                  </td>
                                  <td className="p-2 text-right tabular-nums">{g.runs}{g.openRuns ? <span className="block text-xs text-muted-foreground">{g.openRuns} open</span> : null}</td>
                                  <td className="p-2 text-right tabular-nums">{g.hours}</td>
                                  <td className="p-2 text-right tabular-nums">{g.outageHours}</td>
                                  <td className="p-2 text-right"><Litres value={g.litres} decimals={0} /></td>
                                  <td className="p-2 text-right"><Money value={g.cost} decimals={0} /></td>
                                  <td className="p-2 text-right tabular-nums">
                                    {g.litresPerHour ?? "—"}
                                    {g.expectedLitresPerHour ? <span className="block text-xs text-muted-foreground">expects {g.expectedLitresPerHour}</span> : null}
                                  </td>
                                  <td className="p-2 text-right">{g.costPerHour === null ? "—" : <Money value={g.costPerHour} decimals={0} />}</td>
                                  <td className="p-2 text-xs">
                                    {g.flags.length ? (
                                      <ul className="list-disc space-y-0.5 pl-4 text-amber-700 dark:text-amber-400">{g.flags.map((f) => <li key={f}>{f}</li>)}</ul>
                                    ) : (
                                      <span className="text-muted-foreground">—</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">No generators at this station.</p>
                      )}
                      {s.expenses ? (
                        <p className="text-sm text-muted-foreground">
                          Generator-fuel expenses approved this month: <Money value={s.expenses.booked} decimals={0} /> ({s.expenses.count}), of which{" "}
                          <Money value={s.expenses.linked} decimals={0} /> linked to a refuel. Logged refuels: <Money value={s.totals.cost} decimals={0} />.
                          {Math.abs(s.expenses.gap) >= 1 ? (
                            <span className={s.expenses.gap > 0 ? "font-medium text-amber-700 dark:text-amber-400" : undefined}>
                              {" "}
                              {s.expenses.gap > 0 ? <>Paid <Money value={s.expenses.gap} decimals={0} /> more than was logged as put in: check for refuels not logged.</> : <>Logged <Money value={-s.expenses.gap} decimals={0} /> more than was booked as expenses.</>}
                            </span>
                          ) : null}
                        </p>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}

type Change = { pct: number | null; lowerIsBetter: boolean; month: string } | null;

function Stat({ label, children, change }: { label: string; children: React.ReactNode; change?: Change }) {
  const pct = change?.pct ?? null;
  const better = pct === null || pct === 0 ? null : change!.lowerIsBetter ? pct < 0 : pct > 0;
  return (
    <div className="rounded-lg border p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{children}</dd>
      {change ? (
        <dd className={`mt-0.5 text-xs tabular-nums ${better === null ? "text-muted-foreground" : better ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
          {pct === null ? `Nothing to compare in ${change.month}` : `${pct > 0 ? "+" : ""}${pct}% on ${change.month}`}
        </dd>
      ) : null}
    </div>
  );
}
