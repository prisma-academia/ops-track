import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { listSalesLogs, createSalesLog, CreateSalesLogSchema } from "@/lib/station/handlers/sales-logs";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

/** The station's sales logs (?page= for offset paging). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_READ.key, module: "STATION" },
  handler: (ctx) => listSalesLogs(ctx),
});

/** Record a sale; the price comes from the station's price control at the log date, never from the request. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  body: CreateSalesLogSchema,
  handler: (ctx) => createSalesLog(ctx),
});
