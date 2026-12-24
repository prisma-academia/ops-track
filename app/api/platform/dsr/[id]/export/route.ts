import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { defineRoute } from "@/lib/api/define-route";
import { logger } from "@/lib/logger";
import { dsrExportLink, latestDsrExport, requestDsrExport, runQueuedDsrExports, sendDsrExportLink } from "@/lib/platform/dsr-export";

const ExportAction = z.strictObject({ action: z.enum(["build", "send", "link"]) });

/**
 * Q4 follow-up (CON-012): the copy of the person's data for an EXPORT request.
 *   build: queue a fresh archive and try to build it now (the worker finishes it otherwise)
 *   send:  e-mail the signed link (7 days) to the address on the request (step-up)
 *   link:  show the signed link to send another way (step-up)
 * Only for an export request in progress with a checked identity. Audited.
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: ExportAction,
  handler: async ({ actor, params, body, meta }) => {
    const id = params.id;
    if (body.action === "build") {
      const { request, export: queued } = await requestDsrExport(id, actor.userId);
      await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "dsr.export.build", tenantId: request.tenantId, targetType: "DataSubjectRequest", targetId: id, after: { reference: request.reference, exportId: queued.id }, ip: meta.ip, userAgent: meta.userAgent });
      await runQueuedDsrExports(new Date(), { requestId: id, limit: 1 }).catch((err) => logger.warn({ err, requestId: id }, "dsr_export_inline_failed"));
      return { export: await latestDsrExport(id) };
    }
    await requirePlatformStepUp(actor.userId); // ID-005: personal data leaves OpsTrack
    if (body.action === "send") {
      const { request, export: sent } = await sendDsrExportLink(id, actor.userId);
      await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "dsr.export.send", tenantId: request.tenantId, targetType: "DataSubjectRequest", targetId: id, after: { reference: request.reference, exportId: sent.id, expiresAt: sent.expiresAt }, ip: meta.ip, userAgent: meta.userAgent });
      return { export: sent };
    }
    const { request, exportId, url, expiresAt } = await dsrExportLink(id);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, action: "dsr.export.link", tenantId: request.tenantId, targetType: "DataSubjectRequest", targetId: id, after: { reference: request.reference, exportId }, ip: meta.ip, userAgent: meta.userAgent });
    return { url, expiresAt };
  },
});
