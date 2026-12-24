import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { defineRoute } from "@/lib/api/define-route";
import { EraseDsrInput, eraseDsrSubject } from "@/lib/platform/dsr-erase";

/**
 * Q4 (CON-012): erase a person's personal data for an open deletion request.
 * Names, e-mails and phones are blanked and their logins switched off;
 * financial, ledger and audit rows are kept. Type the reference to confirm;
 * needs a fresh two-step check. Audited with counts only.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: EraseDsrInput,
  handler: async ({ actor, params, body, meta }) => {
    await requirePlatformStepUp(actor.userId); // ID-005
    const { request, counts } = await eraseDsrSubject(params.id, actor.userId, body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "dsr.erase", tenantId: request.tenantId, targetType: "DataSubjectRequest", targetId: request.id, after: { reference: request.reference, ...counts }, ip: meta.ip, userAgent: meta.userAgent });
    return { id: request.id, reference: request.reference, erased: counts };
  },
});
