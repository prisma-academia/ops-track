import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { DriverExpenseBody, recordDriverExpense, withDriverLink } from "@/lib/fleet/driver-trip";

/** FLT-010 follow-up: the driver records what they spent on the trip, with the receipt photo, from the trip link. */
export const POST = defineRoute({
  auth: { kind: "public" },
  body: DriverExpenseBody,
  idempotent: false,
  rateLimit: { name: "driver-trip-expense", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ body, params, meta }) =>
    withDriverLink((params as { token: string }).token, async (link) => {
      const out = await recordDriverExpense(link, body);
      if (!out.replay) {
        await audit({
          module: "FLEET", actorType: "SYSTEM", actorId: `driver-link:${link.linkId}`, tenantId: link.tenantId, action: "trip_cash.expense",
          targetType: "TripCashLine", targetId: out.line.id, after: { transportId: link.transportId, category: body.category, amount: body.amount, receipt: !!body.receiptRef, source: "DRIVER_LINK" }, ip: meta.ip, userAgent: meta.userAgent,
        });
      }
      return { line: { id: out.line.id }, replay: out.replay };
    }),
});
