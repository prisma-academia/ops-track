import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TerminalBody, updateTerminal } from "@/lib/finance/pos-terminals";

/** FIN-008: change a terminal (station, settlement account, lag) or take it out of use. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key, module: "STATION" },
  body: TerminalBody.partial(),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const terminal = await updateTerminal(actor, id, body);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "pos_terminal.update", targetType: "PosTerminal", targetId: id, after: body,
      ip: meta.ip, userAgent: meta.userAgent, module: "STATION",
    });
    return { terminal };
  },
});
