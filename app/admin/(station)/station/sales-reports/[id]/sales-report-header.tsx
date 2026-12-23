// Server component: title, status, dip warning and the sale summary strip.
import type { ReactNode } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CircleDollarSign,
  Droplets,
  Scale,
  Tag,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatHumanReadableDateOnly } from "@/lib/utils";
import {
  balanceSummary,
  effectiveReportTime,
  fmtLitres,
  fmtMoney,
  type DippingAlert,
  type SaleMetrics,
  type SalesReportRow,
} from "./sales-report-model";

const BALANCE_COLOR = { debt: "text-rose-600", overpaid: "text-amber-600", settled: "text-emerald-600" } as const;

function ReportStatusBadge({ status }: { status: SalesReportRow["status"] }) {
  if (status === "APPROVED") {
    return (
      <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-500/30 dark:bg-emerald-500/10">
        <CheckCircle2 className="mr-1.5 size-4" /> Approved
      </Badge>
    );
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="outline" className="border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-500/30 dark:bg-rose-500/10">
        <AlertCircle className="mr-1.5 size-4" /> Rejected
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-500/30 dark:bg-amber-500/10">
      {status === "PARTIAL" ? "Partial" : "Pending Review"}
    </Badge>
  );
}

export function SalesReportHeader({
  report,
  metrics,
  dippingAlert,
  children,
}: {
  report: SalesReportRow;
  metrics: SaleMetrics;
  dippingAlert: DippingAlert | null;
  /** Rendered between the dip warning and the summary (the dip correction island). */
  children?: ReactNode;
}) {
  const reportTime = effectiveReportTime(report);
  const balance = balanceSummary(metrics);
  const balanceColor = BALANCE_COLOR[balance.tone];

  const summaryCards: {
    title: string;
    value: ReactNode;
    hint?: string;
    icon: LucideIcon;
    valueColor?: string;
    iconColor: string;
  }[] = [
    {
      title: "Selling price",
      value: (
        <span className="font-mono tabular-nums">
          {fmtMoney(metrics.pricePerLiter)}
          <span className="text-xs font-normal text-muted-foreground"> / L</span>
        </span>
      ),
      icon: Tag,
      iconColor: "text-indigo-600",
    },
    {
      title: "Litres sold",
      value: `${fmtLitres(metrics.litersSold)} L`,
      hint: report.productType,
      icon: Droplets,
      iconColor: "text-sky-600",
    },
    { title: "Expected amount", value: fmtMoney(metrics.expected), icon: CircleDollarSign, iconColor: "text-indigo-600" },
    {
      title: balance.receivedLabel,
      value: fmtMoney(metrics.received),
      icon: Wallet,
      valueColor: "text-emerald-600",
      iconColor: "text-emerald-600",
    },
    { title: balance.title, value: balance.value, icon: Scale, valueColor: balanceColor, iconColor: balanceColor },
  ];

  return (
    <>
      <div className="flex items-start gap-4">
        <Button variant="outline" size="icon" asChild className="mt-0.5 h-9 w-9 shrink-0">
          <Link href="/admin/station/sales-reports">
            <ArrowLeft className="size-4" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold text-foreground">Daily Sales Submission</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {report.station.name} ({report.station.code}) · {report.productType}
            {report.isDebtRepayment ? " · Debt repayment" : ""} ·{" "}
            {formatHumanReadableDateOnly(report.logDate)}
            {reportTime ? ` at ${reportTime}` : ""}
          </p>
        </div>
        <ReportStatusBadge status={report.status} />
      </div>

      {dippingAlert && report.status !== "APPROVED" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          Opening is {fmtLitres(dippingAlert.openingLiters)} L. The last closing was{" "}
          {fmtLitres(dippingAlert.expectedOpening)} L. Check the stick reading before approving.
        </div>
      )}

      {children}

      <div className="overflow-hidden rounded-lg border border-border bg-muted/30">
        <p className="border-b border-border bg-background px-4 py-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Sale summary
        </p>
        <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-5">
          {summaryCards.map((item) => (
            <div key={item.title} className="bg-background p-4">
              <div className="flex h-full items-start justify-between gap-3">
                <div className="min-w-0 flex flex-col gap-1.5">
                  <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{item.title}</p>
                  <p className={cn("text-sm font-semibold text-card-foreground", item.valueColor)}>{item.value}</p>
                  {item.hint ? <p className="text-xs text-muted-foreground">{item.hint}</p> : null}
                </div>
                <div className="rounded-full bg-muted/60 p-2.5 outline outline-1 outline-border/50">
                  <item.icon size={14} className={item.iconColor} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
