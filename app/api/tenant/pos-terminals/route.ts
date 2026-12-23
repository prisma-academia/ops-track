import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { TerminalBody, createTerminal, listTerminals } from "@/lib/finance/pos-terminals";

/** FIN-008 (US-4.5): the POS terminal register. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key, module: "STATION" },
  handler: async ({ actor }) => ({ terminals: await listTerminals(actor.tenantId) }),
});

export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key, module: "STATION" },
  body: TerminalBody,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const terminal = await createTerminal(actor, body);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "pos_terminal.create", targetType: "PosTerminal", targetId: terminal.id, after: body,
      ip: meta.ip, userAgent: meta.userAgent, module: "STATION",
    });
    return { terminal };
  },
});
