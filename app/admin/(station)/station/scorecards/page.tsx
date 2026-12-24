import type { Metadata } from "next";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { DomainError } from "@/lib/api/domain-error";
import { parseBusinessDate } from "@/lib/shared/time";
import { attendantScorecards, type AttendantScorecardsResult } from "@/lib/station/scorecards";
import { PageHeader } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Litres, Money, StatusBadge } from "@/components/ds";

export const metadata: Metadata = { title: "Attendant scorecards" };

const STANDING = {
  act: { tone: "danger", label: "Needs a conversation" },
  watch: { tone: "warning", label: "Watch" },
  good: { tone: "success", label: "Good" },
} as const;

/** STN-012 (`todov1/13` S4): per-attendant short/over, variance share and speed, with the reasons. */
export default async function ScorecardsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; stationId?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, "STATION"); // Q26: day approvers and owners only
  const sp = await searchParams;
  const orgId = await resolveActiveOrgId(actor);

  let result: AttendantScorecardsResult | null = null;
  let error: string | null = null;
  try {
    result = await attendantScorecards({
      tenantId: actor.tenantId,
      from: sp.from ? parseBusinessDate(sp.from) ?? undefined : undefined,
      to: sp.to ? parseBusinessDate(sp.to) ?? undefined : undefined,
      stationId: sp.stationId || null,
      orgId,
    });
  } catch (e) {
    if (e instanceof DomainError) error = e.message;
    else throw e;
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Attendant scorecards" />
      <p className="text-sm text-muted-foreground">
        Closed nozzle shifts per attendant: cash short or over against the day&apos;s pump price, how often they were within tolerance, their share of all
        shortages and litres per hour on shift. Every number comes with the reason behind it, so a conversation starts from facts.
      </p>

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Scorecard period">
        <label className="grid gap-1 text-sm">
          <span>From</span>
          <Input type="date" name="from" defaultValue={result?.from ?? sp.from ?? ""} className="w-40" />
        </label>
        <label className="grid gap-1 text-sm">
          <span>To</span>
          <Input type="date" name="to" defaultValue={result?.to ?? sp.to ?? ""} className="w-40" />
        </label>
        {(result && result.stations.length > 1) || sp.stationId ? (
          <label className="grid gap-1 text-sm">
            <span>Station</span>
            <select name="stationId" defaultValue={sp.stationId ?? ""} className="h-9 rounded-md border border-input bg-transparent px-3 text-sm">
              <option value="">All stations in view</option>
              {(result?.stations ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button type="submit">Show</Button>
      </form>

      {error ? <ErrorState title="Can't show these scorecards" description={error} /> : null}

      {result ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Attendants">{result.summary.attendants}</Stat>
            <Stat label="Closed shifts">{result.summary.shifts}</Stat>
            <Stat label="Litres sold">
              <Litres value={result.summary.litersSold} decimals={0} />
            </Stat>
            <Stat label="Net short / over">
              <Money value={result.summary.shortOver} signed decimals={0} />
            </Stat>
          </dl>
          <p className="text-xs text-muted-foreground">
            Cash tolerance per shift: <Money value={result.cashTolerance} decimals={0} /> (Settings → operating policy).
            {result.truncated ? " Only the first 20,000 shifts are counted; choose a shorter period." : ""}
          </p>

          {result.cards.length === 0 ? (
            <EmptyState title="No closed shifts in this period" description="Scorecards appear once attendants close nozzle shifts with their readings and declarations." />
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2">
              {result.cards.map((c) => (
                <li key={c.attendantId}>
                  <Card>
                    <CardHeader className="flex flex-row items-start justify-between gap-3">
                      <div>
                        <CardTitle className="text-base">{c.name}</CardTitle>
                        <p className="text-xs text-muted-foreground">{c.stations.join(", ")}</p>
                      </div>
                      <StatusBadge tone={STANDING[c.standing].tone}>{STANDING[c.standing].label}</StatusBadge>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                        <Fig label="Shifts">
                          {c.shifts}
                          {c.unpricedShifts ? <span className="text-muted-foreground"> ({c.scoredShifts} scored)</span> : null}
                        </Fig>
                        <Fig label="Litres">
                          <Litres value={c.litersSold} decimals={0} />
                        </Fig>
                        <Fig label="Short / over">
                          <Money value={c.shortOver} signed decimals={0} />
                        </Fig>
                        <Fig label="Within tolerance">{c.cleanRate === null ? "—" : `${Math.round(c.cleanRate)}%`}</Fig>
                        <Fig label="Share of shortages">{c.varianceShare === null ? "—" : `${Math.round(c.varianceShare)}%`}</Fig>
                        <Fig label="Litres per hour">{c.litersPerHour === null ? "—" : Math.round(c.litersPerHour).toLocaleString("en-NG")}</Fig>
                      </dl>
                      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                        {c.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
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

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

function Fig({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{children}</dd>
    </div>
  );
}
