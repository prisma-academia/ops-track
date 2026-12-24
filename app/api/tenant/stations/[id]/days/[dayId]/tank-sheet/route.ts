import { defineRoute } from "@/lib/api/define-route";
import { requireDayRead } from "@/lib/station/day-api";
import { dayTankSheet } from "@/lib/station/tank-readings";

/**
 * STN-002 (TankSession v2): the day's tank sheet. Per tank: every reading
 * (cm, water, temperature, litres, litres at 15 °C), opening, receipts,
 * closing, meter sales, book and variance against the product's tolerance.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  handler: async ({ actor, params }) => {
    requireDayRead(actor);
    return dayTankSheet(actor.tenantId, params.id, params.dayId);
  },
});
