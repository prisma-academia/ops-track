import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { SalesReportsManager } from "./sales-reports-manager";
import { resolveActiveOrgId } from "@/lib/auth/org-scope";
import { resolveReportRange } from "@/lib/reports/date-range";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { loadSalesReportRows } from "@/lib/sales/report-rows";

/** PERF-001 (H-1): most rows one page load may carry; the UI says when it is hit. */
const REPORT_ROW_CAP = 3000;
const DAY = 86_400_000;

function localDay(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export default async function SalesReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_SALES_REPORTS_READ.key);

  const [activeOrgId, tenant, params] = await Promise.all([
    resolveActiveOrgId(actor),
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { settingsJson: true } }),
    searchParams,
  ]);
  const range = resolveReportRange(params, localDay(new Date(), parseTenantSettings(tenant?.settingsJson).timezone));

  const scope: Prisma.SalesLogWhereInput = {
    tenantId: actor.tenantId,
    ...(activeOrgId ? { station: { organizationId: activeOrgId } } : {}),
  };

  const stationWhere: Prisma.StationWhereInput = {
    tenantId: actor.tenantId,
    ...(activeOrgId ? { organizationId: activeOrgId } : {}),
  };

  const { rows: salesReports, truncated } = await loadSalesReportRows(scope, range, REPORT_ROW_CAP);

  const stations = await prisma.station.findMany({
    where: stationWhere,
    select: {
      id: true,
      name: true,
      code: true,
    },
    orderBy: { name: "asc" },
  });

  // Dips for the same window, one extra day each side for time-zone edges.
  const minDate: Date | undefined = salesReports.length ? new Date(range.fromDate.getTime() - DAY) : undefined;
  const maxDate: Date | undefined = salesReports.length ? new Date(range.toExclusive.getTime() + DAY) : undefined;

  // Fetch legacy TankDipping records and DippingSession records for the date range
  const [dippings, dippingSessions] = minDate && maxDate ? await Promise.all([
    prisma.tankDipping.findMany({
      where: { 
        tenantId: actor.tenantId,
        recordedAt: {
          gte: minDate,
          lte: maxDate,
        }
      },
      include: {
        tank: {
          select: {
            productType: true,
            stationId: true,
          },
        },
      },
    }),
    prisma.dippingSession.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [
          {
            openedAt: {
              gte: minDate,
              lte: maxDate,
            },
          },
          {
            closings: {
              some: {
                recordedAt: {
                  gte: minDate,
                  lte: maxDate,
                },
              },
            },
          },
        ],
      },
      include: {
        tank: true,
        closings: true,
      },
    }),
  ]) : [[], []];

  // Map dippings and dipping sessions into the sales reports server-side
  const mappedReports = salesReports.map((report) => {
    let openingDip = 0;
    let closingDip = 0;
    let pricePerLiter = Number(report.pricePerLiter || 0);

    // 1. Direct relation check if generated via DippingClosing or lookup via dippingClosingId
    if (report.dippingClosing || report.dippingClosingId) {
      type ClosingLite = { id: string; closingLiters: Prisma.Decimal; appliedPrice: Prisma.Decimal; recordedAt: Date };
      let foundClosing: ClosingLite | null | undefined = report.dippingClosing;
      let foundSession: { openingLiters: Prisma.Decimal; closings: ClosingLite[] } | null | undefined = report.dippingClosing?.session;

      if (!foundClosing && report.dippingClosingId) {
        for (const ds of dippingSessions) {
          const c = ds.closings.find((c) => c.id === report.dippingClosingId);
          if (c) {
            foundSession = ds;
            foundClosing = c;
            break;
          }
        }
      }

      if (foundClosing && foundSession) {
        closingDip = Number(foundClosing.closingLiters);
        if (foundClosing.appliedPrice) {
          pricePerLiter = Number(foundClosing.appliedPrice);
        }
        
        // Use closings directly from the included session instead of looking up in dippingSessions
        const sortedClosings = [...(foundSession.closings || [])].sort(
          (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
        );
        
        const closingIndex = sortedClosings.findIndex((c) => c.id === foundClosing.id);
        if (closingIndex > 0) {
          // Opening dip for this specific closing interval is the previous closing's liters
          openingDip = Number(sortedClosings[closingIndex - 1].closingLiters);
        } else {
          // First closing interval opens with session openingLiters
          openingDip = Number(foundSession.openingLiters);
        }
      }
    }

    const logDateStr = report.logDate.toDateString();

    // 2. Check DippingSession records matching date, station, and product type if opening/closing not set
    if (openingDip === 0 || closingDip === 0) {
      dippingSessions.forEach((ds) => {
        const isActiveOnDate = ds.openedAt.toDateString() === logDateStr || ds.closings.some(c => c.recordedAt.toDateString() === logDateStr);
        if (
          ds.stationId === report.stationId &&
          ds.tank?.productType === report.productType &&
          isActiveOnDate
        ) {
          // Attempt to guess the interval by matching the volume sold
          let matched = false;
          let prevLiters = Number(ds.openingLiters);
          const sortedClosings = [...ds.closings].sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());
          
          for (const c of sortedClosings) {
            const closingLiters = Number(c.closingLiters);
            const sold = prevLiters - closingLiters;
            if (Math.abs(sold - Number(report.litersSold)) < 0.1) {
              openingDip = prevLiters;
              closingDip = closingLiters;
              matched = true;
              break;
            }
            prevLiters = closingLiters;
          }

          if (!matched) {
            if (openingDip === 0) openingDip = Number(ds.openingLiters);
            if (closingDip === 0 && ds.closings.length > 0) {
              closingDip = Number(ds.closings[ds.closings.length - 1].closingLiters);
            }
          }
          if (pricePerLiter === 0) pricePerLiter = Number(ds.pricePerLiter);
        }
      });
    }

    // 3. Fallback to legacy TankDipping records
    if (openingDip === 0 || closingDip === 0) {
      dippings.forEach((dip) => {
        if (
          dip.tank?.stationId === report.stationId &&
          dip.tank?.productType === report.productType &&
          dip.recordedAt.toDateString() === logDateStr
        ) {
          if ((dip.reason === "OPENING_DIP" || dip.shift === "MORNING") && openingDip === 0) {
            openingDip = Number(dip.dippingLiters);
          } else if ((dip.reason === "CLOSING_DIP" || dip.shift === "EVENING") && closingDip === 0) {
            closingDip = Number(dip.dippingLiters);
          }
        }
      });
    }

    const manager = report.recordedBy;
    const stationManagerName = manager
      ? `${manager.firstName ?? ""} ${manager.lastName ?? ""}`.trim() || manager.email
      : "—";

    return {
      ...report,
      parentSaleId: report.parentdeliveryId ?? null,
      openingDip,
      closingDip,
      pricePerLiter,
      stationManagerName,
    };
  });

  const serializedReports = JSON.parse(JSON.stringify(mappedReports));
  const serializedStations = JSON.parse(JSON.stringify(stations));
 
  return (
    <SalesReportsManager
      initialReports={serializedReports}
      stations={serializedStations}
      range={{ from: range.from, to: range.to }}
      limited={truncated ? { kind: "rows", cap: REPORT_ROW_CAP } : range.clamped ? { kind: "span" } : null}
    />
  );
}
