import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { DomainError } from "@/lib/api/domain-error";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MAX_DAYS = 400;

/**
 * DM-008: daily KPIs from the read models (never the raw tables). Station-day
 * reviewers and owners only, since this is every station's sales.
 * ?from=YYYY-MM-DD&to=YYYY-MM-DD (default: the last 30 days), &stationId= to narrow.
 */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, "STATION");
    const q = new URL(request.url).searchParams;
    const to = Day.parse(q.get("to") ?? new Date().toISOString().slice(0, 10));
    const from = Day.parse(q.get("from") ?? new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10));
    const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (span < 0 || span > MAX_DAYS) throw new DomainError(400, "validation_error", `Choose a range of up to ${MAX_DAYS} days.`);
    const businessDate = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) };
    const stationId = q.get("stationId") ?? undefined;
    const [days, stations] = await Promise.all([
      prisma.kpiTenantDay.findMany({ where: { tenantId: actor.tenantId, businessDate }, orderBy: { businessDate: "asc" } }),
      prisma.kpiStationDay.findMany({
        where: { tenantId: actor.tenantId, businessDate, ...(stationId ? { stationId } : {}) },
        orderBy: [{ businessDate: "asc" }, { stationId: "asc" }, { productType: "asc" }],
        include: { station: { select: { name: true } } },
      }),
    ]);
    return ok({ from, to, days, stations });
  } catch (e) {
    return handleError(e);
  }
}
