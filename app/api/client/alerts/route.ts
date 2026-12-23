import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { getLowBalanceSettings, LOW_BALANCE_MAX, setLowBalanceAmount } from "@/lib/commercial/low-balance";

/** COM-004: the account's low-balance alert (prepaid): the amount, when it last went out, and the balance now. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => ({ lowBalance: await getLowBalanceSettings(actor.tenantId, actor.clientId) }),
});

/** COM-004: set the low-balance alert amount, or null to switch it off. */
export const PATCH = defineRoute({
  auth: { kind: "client", can: "billing" },
  body: z.object({ lowBalanceAmount: z.number().positive().max(LOW_BALANCE_MAX).nullable() }),
  handler: async ({ actor, body, meta }) => {
    const before = await getLowBalanceSettings(actor.tenantId, actor.clientId);
    const lowBalance = await setLowBalanceAmount(actor.tenantId, actor.clientId, body.lowBalanceAmount);
    await audit({
      actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId,
      action: "client.low_balance_alert.update", targetType: "Client", targetId: actor.clientId,
      before: { amount: before.amount }, after: { amount: lowBalance.amount }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { lowBalance };
  },
});
