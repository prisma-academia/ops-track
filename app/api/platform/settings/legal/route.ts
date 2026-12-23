import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { getLegalDocuments, LegalVersionInput, publishLegalVersion } from "@/lib/platform/console-settings";

export const dynamic = "force-dynamic";

/** CON-014: published versions of the terms, privacy notice and DPA. */
export async function GET() {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    return ok(await getLegalDocuments());
  } catch (e) {
    return handleError(e);
  }
}

/** Publish a new version (versions are only ever added). */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    const body = LegalVersionInput.parse(await request.json());
    const entry = await publishLegalVersion(body, actor.userId);
    const meta = requestMeta(request);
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
    return ok({ document: body.document, version: entry });
  } catch (e) {
    return handleError(e);
  }
}
