import type { Metadata } from "next";
import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { DomainError } from "@/lib/api/domain-error";
import { tenantScope } from "@/lib/db/repositories";
import { businessDateOf, parseBusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { formatDateTime } from "@/lib/format";
import { staffReceivables } from "@/lib/exceptions/staff-receivables";
import { PageHeader } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Money, StatusBadge } from "@/components/ds";
import { RecordRepayment } from "./record-repayment";

export const metadata: Metadata = { title: "Staff receivables" };

type Register = Awaited<ReturnType<typeof staffReceivables>>;

/**
 * EXC-001 (US-4.4): what each staff member owes for cash shortages charged to
 * them from the exceptions inbox, verified and awaiting verification.
 * R2-2: day approvers and owners only; repayments (cash or payroll) lower
 * what each person still owes.
 */
export default async function StaffReceivablesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; stationId?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, "STATION"); // R2-2: day approvers and owners only
  const sp = await searchParams;
  const orgId = await resolveActiveOrgId(actor);
  const today = businessDateOf(new Date(), (await getTenantPolicy(actor.tenantId)).timezone);

  let result: Register | null = null;
  let error: string | null = null;
  try {
    result = await staffReceivables(tenantScope(), {
      from: sp.from ? parseBusinessDate(sp.from) ?? undefined : undefined,
      to: sp.to ? parseBusinessDate(sp.to) ?? undefined : undefined,
      stationId: sp.stationId || null,
      orgId,
    });
  } catch (e) {
    if (e instanceof DomainError) error = e.message;
    else throw e;
  }

  const csvHref = result
    ? `/api/tenant/exceptions/staff-receivables?${new URLSearchParams({ from: result.from, to: result.to, format: "csv", ...(sp.stationId ? { stationId: sp.stationId } : {}) }).toString()}`
    : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Staff receivables" />
      <p className="text-sm text-muted-foreground">
        Cash shortages resolved as &ldquo;charge to staff&rdquo; in the <Link href="/admin/command/exceptions" className="text-primary hover:underline">exceptions inbox</Link>,
        per person. The station day already put each shortage on staff receivables; this shows who owes what. A charge counts as verified once someone
        other than the resolver has checked it. Record a repayment when the person pays back in cash or through a pay deduction; &ldquo;Still owed&rdquo;
        counts every charge and repayment, whatever the period.
      </p>

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Register period">
        <label className="grid gap-1 text-sm">
          <span>Resolved from</span>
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
        {csvHref && result?.lines.length ? (
          <Button variant="outline" asChild>
            <a href={csvHref}>Download CSV</a>
          </Button>
        ) : null}
      </form>

      {error ? <ErrorState title="Can't show the register" description={error} /> : null}

      {result ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Stat label="People">{result.lines.length}</Stat>
            <Stat label="Shortages">{result.totals.count}</Stat>
            <Stat label="Repaid in period">
              <Money value={result.totals.repaid} decimals={0} />
            </Stat>
            <Stat label="Still owed">
              <Money value={result.totals.outstanding} decimals={0} />
            </Stat>
            <Stat label="Verified">
              <Money value={result.totals.verified} decimals={0} />
            </Stat>
            <Stat label="Awaiting verification">
              <Money value={result.totals.pending} decimals={0} />
            </Stat>
          </dl>

          {result.lines.length === 0 ? (
            <EmptyState title="Nobody has been charged in this period" description="When a cash shortage is resolved as 'Charge to staff', the person and amount show here." />
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2">
              {result.lines.map((l) => (
                <li key={l.user.id}>
                  <Card>
                    <CardHeader className="flex flex-row items-start justify-between gap-3">
                      <div>
                        <CardTitle className="text-base">{l.user.name}</CardTitle>
                        <p className="text-xs text-muted-foreground">
                          {l.count} shortage{l.count === 1 ? "" : "s"} in period (<Money value={l.total} decimals={0} />)
                          {l.repaid ? <> · repaid <Money value={l.repaid} decimals={0} /></> : null}
                          {l.user.active ? "" : " · no longer active"}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-lg font-semibold tabular-nums" title="Still owed, all time">
                          <Money value={l.outstanding} decimals={0} />
                        </span>
                        <span className="text-xs text-muted-foreground">still owed</span>
                        <RecordRepayment user={{ id: l.user.id, name: l.user.name }} outstanding={l.outstanding} stations={result.stations} today={today} />
                      </div>
                    </CardHeader>
                    <CardContent>
                      <ul className="divide-y divide-border text-sm">
                        {l.items.map((i) => (
                          <li key={i.ticketId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <Link href={`/admin/station/tickets/${i.ticketId}`} className="block truncate hover:underline">
                                {i.title}
                              </Link>
                              <span className="text-xs text-muted-foreground">
                                {i.station.name}
                                {i.resolvedAt ? ` · ${formatDateTime(i.resolvedAt)}` : ""}
                              </span>
                            </div>
                            <span className="flex items-center gap-2">
                              <StatusBadge tone={i.verified ? "success" : "warning"}>{i.verified ? "Verified" : "Awaiting verification"}</StatusBadge>
                              <span className="tabular-nums">
                                <Money value={i.amount} decimals={0} />
                              </span>
                            </span>
                          </li>
                        ))}
                        {l.repayments.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <span className="block truncate">{p.method === "CASH" ? "Repaid in cash" : "Deducted from pay"}</span>
                              <span className="text-xs text-muted-foreground">
                                {p.paidOn}
                                {p.station ? ` · ${p.station.name}` : ""}
                                {p.note ? ` · ${p.note}` : ""}
                              </span>
                            </div>
                            <span className="flex items-center gap-2">
                              <StatusBadge tone="info">{p.method === "CASH" ? (p.posted ? "In the books" : "Not posted") : "Payroll"}</StatusBadge>
                              <span className="tabular-nums">
                                <Money value={-p.amount} signed decimals={0} />
                              </span>
                            </span>
                          </li>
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
