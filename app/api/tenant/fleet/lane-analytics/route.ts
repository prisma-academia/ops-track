import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { laneAnalytics } from "@/lib/fleet/lane-analytics";
import { lanePnl } from "@/lib/fleet/lane-pnl";

const DAY = 86_400_000;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

/** FLT-009: transit, waiting, turnaround, demurrage and loss per lane, truck, transporter and driver, and lane P&L (default: the last 90 days). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_REPORTS_READ.key, module: "FLEET" },
  query: z.object({ from: isoDate, to: isoDate }),
  handler: async ({ actor, query }) => {
    const to = query.to ? new Date(`${query.to}T23:59:59.999Z`) : new Date();
    const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : new Date(to.getTime() - 90 * DAY);
    if (from > to) throw new DomainError(400, "validation_error", "The start date is after the end date.");
    if (to.getTime() - from.getTime() > 400 * DAY) throw new DomainError(400, "validation_error", "Pick a range of at most 400 days.");
    // FLT-009 follow-up: lane P&L (revenue, product, haulage, trip cash, margin) beside the timings.
    const [analytics, pnl] = await Promise.all([laneAnalytics(actor.tenantId, { from, to }), lanePnl(actor.tenantId, { from, to })]);
    return { analytics, pnl };
  },
});
