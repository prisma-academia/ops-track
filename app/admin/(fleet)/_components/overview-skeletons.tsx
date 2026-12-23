import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * UX-009: one skeleton per fleet overview tile, so each tile streams in on
 * its own (Suspense fallbacks in the page) and the route loading state is the
 * same pieces put together.
 */
function Busy({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function KpiTilesSkeleton() {
  return (
    <Busy label="Loading figures…" className="md:col-span-full">
      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Card key={i} className="rounded-2xl border border-border/80 bg-card p-5 sm:p-6 flex flex-col justify-between shadow-2xs">
            <div className="flex items-center justify-between">
              <Skeleton className="size-11 rounded-xl" />
              <Skeleton className="h-4 w-12 rounded-md" />
            </div>
            <div className="mt-5 space-y-2">
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-4 w-36" />
            </div>
            <div className="mt-5">
              <Skeleton className="h-5 w-24 rounded-full" />
            </div>
          </Card>
        ))}
      </div>
    </Busy>
  );
}

export function ChartsSkeleton() {
  return (
    <Busy label="Loading charts…" className="col-span-full">
      {/* Charts Row */}
      <div className="col-span-full grid gap-4 md:grid-cols-3">
        {/* Sales Overview Chart */}
        <Card className="md:col-span-2 shadow-xs border-border/40">
          <CardHeader className="flex flex-row items-center justify-between pb-4">
            <div className="space-y-1">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-3 w-48" />
            </div>
            <Skeleton className="h-8 w-28 rounded-md" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-[280px] w-full rounded-lg" />
          </CardContent>
        </Card>
    
        {/* Earning Report Chart */}
        <Card className="shadow-xs border-border/40">
          <CardHeader className="pb-4">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-3 w-40 mt-1" />
          </CardHeader>
          <CardContent className="space-y-4">
            <Skeleton className="h-[200px] w-full rounded-lg" />
            <div className="space-y-2 pt-2 border-t">
              <div className="flex justify-between">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-3 w-16" />
              </div>
              <div className="flex justify-between">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-16" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </Busy>
  );
}

export function PerformersSkeleton() {
  return (
    <Busy label="Loading top performers…" className="col-span-full">
      {/* Performers Section */}
      <Card className="col-span-full shadow-xs border-border/40">
        <CardHeader className="flex flex-row items-center justify-between pb-4">
          <div className="space-y-1">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="h-8 w-32 rounded-md" />
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center justify-between py-2 border-b last:border-none">
                <div className="flex items-center gap-3">
                  <Skeleton className="h-8 w-8 rounded-full" />
                  <div className="space-y-1">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
                <Skeleton className="h-5 w-20" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </Busy>
  );
}
