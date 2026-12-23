import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { cancelTransfer, receiveTransfer } from "@/lib/inventory/transfers";

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("receive"),
    toTankId: z.string().optional().nullable(),
    litresReceived: z.coerce.number().min(0).max(1_000_000),
    receivedAt: z.coerce.date().optional().nullable(),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(1).max(500) }),
]);

/** INV-003: receive a transfer (variance against what was sent; beyond tolerance raises an exception) or cancel it while in transit. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const result = body.action === "receive" ? await receiveTransfer(actor, params.id, body) : await cancelTransfer(actor, params.id, body.reason);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: body.action === "receive" ? "stock_transfer.received" : "stock_transfer.cancelled",
      targetType: "StockTransfer",
      targetId: params.id,
      after: body.action === "receive" ? { litresReceived: body.litresReceived, ...result } : { reason: body.reason },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { transfer: result };
  },
});
