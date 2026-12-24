import type { Metadata } from "next";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/api/domain-error";
import { parseBusinessDate } from "@/lib/shared/time";
import { myScorecard, type MyScorecardResult } from "@/lib/station/scorecards";
import { PageHeader } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Litres, Money, StatusBadge } from "@/components/ds";

export const metadata: Metadata = { title: "My scorecard" };

const STANDING = {
  act: { tone: "danger", label: "Needs a conversation" },
  watch: { tone: "warning", label: "Watch" },
  good: { tone: "success", label: "Good" },
} as const;

/** Q26 follow-up: an attendant's own scorecard (closed nozzle shifts), never a colleague's. */
export default async function MyCardPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_SHIFTS_READ.key, "STATION");
  const sp = await searchParams;

  let result: MyScorecardResult | null = null;
  let error: string | null = null;
  try {
    result = await myScorecard({
      tenantId: actor.tenantId,
      userId: actor.userId,
      from: sp.from ? parseBusinessDate(sp.from) ?? undefined : undefined,
      to: sp.to ? parseBusinessDate(sp.to) ?? undefined : undefined,
    });
  } catch (e) {
    if (e instanceof DomainError) error = e.message;
    else throw e;
  }
  const c = result?.card ?? null;

  return (
    <div className="space-y-6">
      <PageHeader title="My scorecard" />
      <p className="text-sm text-muted-foreground">
        Your closed nozzle shifts: cash short or over against the day&apos;s pump price, how often you were within tolerance and your speed on shift.
        Only you, your supervisors and the owner see these figures.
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
        <Button type="submit">Show</Button>
      </form>

      {error ? <ErrorState title="Can't show your scorecard" description={error} /> : null}

      {result && !c ? <EmptyState title="No closed shifts in this period" description="Your card appears once you close a nozzle shift with its readings and declaration." /> : null}

      {c ? (
        <Card className="max-w-2xl">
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
            <p className="text-xs text-muted-foreground">
              Cash tolerance per shift: <Money value={result?.cashTolerance ?? 0} decimals={0} />.
            </p>
          </CardContent>
        </Card>
      ) : null}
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
