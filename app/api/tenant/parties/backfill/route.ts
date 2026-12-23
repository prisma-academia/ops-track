import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { backfillParties } from "@/lib/parties/backfill";
import { PARTY_OWNER_ONLY } from "@/lib/parties/access";

/**
 * DM-004 migration: create a counterparty for every customer, client,
 * organization, supplier and transporter that has none yet. dryRun (default)
 * only reports. Safe to run again: linked records are skipped.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: PARTY_OWNER_ONLY },
  body: z.object({ dryRun: z.boolean().default(true) }),
  handler: async ({ actor, body, meta }) => {
    const result = await backfillParties(actor.tenantId, { dryRun: body.dryRun });
    if (!body.dryRun) {
      await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "party.backfill", targetType: "Party", targetId: null, after: { created: result.created, skipped: result.skipped, bySource: result.bySource }, ip: meta.ip, userAgent: meta.userAgent });
    }
    return result;
  },
});
