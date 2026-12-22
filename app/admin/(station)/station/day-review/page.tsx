import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { Card, CardContent } from "@/components/ui/card";
import { StationDays } from "@/components/station/day/station-days";

/** STN-006 (US-3.5): every station day waiting for review, in one place. */

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
const label: Record<string, string> = { SUBMITTED: "Submitted", UNDER_REVIEW: "Under review", RETURNED: "Returned for fixes", REOPENED: "Reopened" };

type Summary = { sales?: { amount: number }; tenders?: { shortOver: number }; pendingSales?: number; payments?: { pending: number } };

export default async function DayReviewPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, "STATION");
  const { day: selectedId } = await searchParams;
  const days = await prisma.stationDay.findMany({
    where: { tenantId: actor.tenantId, status: { in: ["SUBMITTED", "UNDER_REVIEW", "RETURNED", "REOPENED"] } },
    orderBy: [{ businessDate: "asc" }],
    take: 200,
    select: {
      id: true,
      businessDate: true,
      status: true,
      summary: true,
      submittedById: true,
      station: { select: { id: true, name: true } },
      _count: { select: { exceptions: { where: { status: { in: ["OPEN", "PENDING_APPROVAL"] } } } } },
    },
  });
  const selected = days.find((d) => d.id === selectedId) ?? days.find((d) => d.status !== "RETURNED") ?? null;

  return (
    <div className="space-y-6">
      <PageHeader title="Day review" />
      <p className="text-sm text-muted-foreground">Station days waiting for review, oldest first. Verify payments in bulk, then approve or return each day.</p>
      {days.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">Nothing to review. Submitted station days will appear here.</CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[22rem_1fr]">
          <nav aria-label="Days to review" className="flex flex-col gap-2">
            {days.map((d) => {
              const s = (d.summary ?? {}) as Summary;
              const pending = (s.pendingSales ?? 0) + (s.payments?.pending ?? 0);
              const gap = s.tenders?.shortOver ?? 0;
              const current = selected?.id === d.id;
              return (
                <Link
                  key={d.id}
                  href={`?day=${d.id}`}
                  aria-current={current ? "page" : undefined}
                  className={`rounded-md border p-3 text-sm hover:bg-muted ${current ? "border-primary bg-muted" : "border-border"}`}
                >
                  <span className="flex justify-between gap-2 font-medium">
                    <span>{d.station.name}</span>
                    <span className="text-muted-foreground">{d.businessDate.toLocaleDateString("en-NG", { timeZone: "UTC", day: "numeric", month: "short" })}</span>
                  </span>
                  <span className="mt-1 block text-muted-foreground">
                    {label[d.status]}
                    {s.sales ? ` · sales ${naira(s.sales.amount)}` : ""}
                    {gap ? ` · ${gap < 0 ? "short" : "over"} ${naira(Math.abs(gap))}` : ""}
                    {pending ? ` · ${pending} to verify` : ""}
                    {d._count.exceptions ? ` · ${d._count.exceptions} exception${d._count.exceptions === 1 ? "" : "s"}` : ""}
                    {d.submittedById === actor.userId && !actor.isOwner ? " · submitted by you" : ""}
                  </span>
                </Link>
              );
            })}
          </nav>
          {selected ? (
            <StationDays
              key={selected.id}
              stationId={selected.station.id}
              initialDayId={selected.id}
              hideList
              canOperate={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)}
              canReview={hasPermission(actor, PERMISSIONS.TENANT_SHIFTS_WRITE.key)}
              isOwner={actor.isOwner}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
