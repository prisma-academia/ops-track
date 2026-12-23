"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- list rows come untyped from three APIs */
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, TrendingUp, Truck, Wallet } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { apiGet } from "@/lib/client/api";
import { cn, formatHumanReadableDate, formatHumanReadableDateOnly } from "@/lib/utils";
import { groupNumber, naira, saleRevenue, statusPill, waybillSummary } from "./station-details-model";

function ActivityCard({
  icon,
  title,
  description,
  href,
  moreLabel,
  loading,
  empty,
  emptyText,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  href: string;
  moreLabel: string;
  loading: boolean;
  empty: boolean;
  emptyText: string;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col justify-between border-stone-200 dark:border-stone-800 bg-white/60 dark:bg-stone-950/60 backdrop-blur-xs shadow-sm">
      <div>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              {icon}
              {title}
            </CardTitle>
            <CardDescription className="text-xs">{description}</CardDescription>
          </div>
          <Button variant="ghost" size="sm" asChild className="h-7 text-xs text-primary hover:text-primary gap-1 px-2 font-medium shrink-0">
            <Link href={href}>
              View more <ArrowRight size={12} />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground text-xs">
              <SpinnerEllipsis />
            </div>
          ) : empty ? (
            <p className="text-xs text-muted-foreground py-4 text-center">{emptyText}</p>
          ) : (
            <div className="space-y-3">{children}</div>
          )}
        </CardContent>
      </div>
      <div className="p-4 pt-0">
        <Button variant="outline" size="sm" asChild className="w-full text-xs h-8 gap-1.5 font-medium">
          <Link href={href}>
            {moreLabel} <ArrowRight size={12} />
          </Link>
        </Button>
      </div>
    </Card>
  );
}

/** Client island: the last three sales, expenses and waybills, loaded after the page shows. */
export function StationActivitySnapshot({ stationId }: { stationId: string }) {
  const [sales, setSales] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [waybills, setWaybills] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const base = `/api/tenant/stations/${stationId}`;
    const firstThree = (res: { data?: unknown }) => (Array.isArray(res.data) ? res.data.slice(0, 3) : []);
    Promise.all([
      apiGet<any[]>(`${base}/sales-logs?page=1&take=3&status=APPROVED`),
      apiGet<any[]>(`${base}/expenses?page=1&take=3`),
      apiGet<any[]>(`${base}/waybills?page=1&take=3`),
    ]).then(([salesRes, expensesRes, waybillRes]) => {
      if (cancelled) return;
      setSales(firstThree(salesRes));
      setExpenses(firstThree(expensesRes));
      setWaybills(firstThree(waybillRes));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [stationId]);

  const q = `?stationId=${stationId}`;

  return (
    <div className="grid gap-6 md:grid-cols-3">
      <ActivityCard
        icon={<TrendingUp size={15} className="text-emerald-500" />}
        title="Recent Sales"
        description="Last 3 recorded sales logs"
        href={`/admin/station/sales-reports${q}`}
        moreLabel="View more sales"
        loading={loading}
        empty={sales.length === 0}
        emptyText="No sales recorded yet."
      >
        {sales.map((sale) => (
          <div key={sale.id} className="flex items-center justify-between gap-3 py-2 border-b border-border/40 last:border-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Badge variant="secondary" className="text-xs font-mono">{sale.productType}</Badge>
                <span className="text-xs text-muted-foreground truncate">{formatHumanReadableDateOnly(sale.logDate)}</span>
              </div>
              <p className="text-xs font-mono text-muted-foreground mt-0.5">{groupNumber(Number(sale.litersSold))} L</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-sm font-bold font-mono text-foreground">{naira(saleRevenue(sale), { min: 2, max: 3 })}</p>
              <Badge variant="outline" className={cn("text-xs mt-0.5", statusPill(sale.status))}>
                {sale.status ?? "PENDING"}
              </Badge>
            </div>
          </div>
        ))}
      </ActivityCard>

      <ActivityCard
        icon={<Wallet size={15} className="text-amber-500" />}
        title="Recent Expenses"
        description="Last 3 recorded expenses"
        href={`/admin/station/expenses${q}`}
        moreLabel="View more expenses"
        loading={loading}
        empty={expenses.length === 0}
        emptyText="No expenses recorded yet."
      >
        {expenses.map((expense) => {
          const expenseDate = expense.expenseDate || expense.createdAt;
          return (
            <div key={expense.id} className="flex items-start justify-between gap-2 py-2 border-b border-border/40 last:border-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-xs">{expense.category?.replace(/_/g, " ") || "EXPENSE"}</Badge>
                  <span className="text-xs text-muted-foreground truncate">
                    {expenseDate ? formatHumanReadableDateOnly(expenseDate) : "—"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground truncate mt-1">{expense.description || "No description"}</p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-xs font-mono font-semibold text-foreground">{naira(Number(expense.amount), { min: 2, max: 3 })}</p>
                {expense.status && (
                  <Badge variant="outline" className={cn("text-xs mt-0.5", statusPill(expense.status))}>
                    {expense.status}
                  </Badge>
                )}
              </div>
            </div>
          );
        })}
      </ActivityCard>

      <ActivityCard
        icon={<Truck size={15} className="text-blue-500" />}
        title="Recent Waybills"
        description="Last 3 fuel deliveries"
        href={`/admin/station/waybills${q}`}
        moreLabel="View more waybills"
        loading={loading}
        empty={waybills.length === 0}
        emptyText="No waybill deliveries yet."
      >
        {waybills.map((wb) => {
          const { productType, dispatchedAt, litres } = waybillSummary(wb);
          return (
            <div key={wb.id} className="flex items-center justify-between gap-3 py-2 border-b border-border/40 last:border-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-xs font-mono">{productType}</Badge>
                  <span className="text-xs text-muted-foreground truncate">
                    {dispatchedAt ? formatHumanReadableDate(dispatchedAt).split(" ").slice(0, 3).join(" ") : "—"}
                  </span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-xs font-mono font-semibold text-foreground">{groupNumber(litres)} L</p>
              </div>
            </div>
          );
        })}
      </ActivityCard>
    </div>
  );
}
