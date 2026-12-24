import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { getLegalDocuments, LegalVersionInput, publishLegalVersion } from "@/lib/platform/console-settings";

export const dynamic = "force-dynamic";

/** CON-014: published versions of the terms, privacy notice and DPA. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async () => getLegalDocuments(),
});

/** Publish a new version (versions are only ever added). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: LegalVersionInput,
  handler: async ({ actor, body, meta }) => {
    const entry = await publishLegalVersion(body, actor.userId);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_settings.legal_version",
      tenantId: null,
      targetType: "PlatformSetting",
      targetId: `legal.documents:${body.document}`,
      after: { document: body.document, ...entry },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { document: body.document, version: entry };
  },
});
