import { weeklyActivity, type WeeklyActivity } from "./weekly";
import { prisma } from "@/lib/db/client";
import { addDays, businessDateOf, businessDayWindow } from "@/lib/shared/time";

/**
 * UX-008 / UX-007: the client portal's last 14 days of dispensed fills, read
 * with a date bound (not the 20 most recent orders the tables use), summed
 * into this week vs last week in the tenant time zone. Cancelled, voided and
 * not-yet-dispensed fills do not count.
 */
export async function clientWeeklyActivity(tenantId: string, clientId: string, timeZone: string, now: Date = new Date()): Promise<WeeklyActivity> {
  const since = businessDayWindow(addDays(businessDateOf(now, timeZone), -13), timeZone).start;
  const rows = await prisma.clientFuelOrder.findMany({
    where: {
      tenantId,
      clientId,
      status: "DISPENSED",
      OR: [{ dispensedAt: { gte: since } }, { dispensedAt: null, createdAt: { gte: since } }],
    },
    select: { liters: true, totalAmount: true, dispensedAt: true, createdAt: true },
  });
  return weeklyActivity(
    rows.map((r) => ({ liters: r.liters.toString(), totalAmount: r.totalAmount.toString(), at: r.dispensedAt ?? r.createdAt })),
    now,
    timeZone,
  );
}
