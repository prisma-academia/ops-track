import { prisma } from "@/lib/db/client";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { ConsoleSecuritySchema, getConsoleSecurity, setConsoleSecurity } from "@/lib/platform/console-settings";

export const dynamic = "force-dynamic";

/** CON-001: the console's two-step sign-in policy and IP allowlist. */
export async function GET() {
  try {
    await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    return ok(await getConsoleSecurity(0));
  } catch (e) {
    return handleError(e);
  }
}

/** Owners only, with a fresh two-step code: this decides who can reach the console. */
export async function PUT(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    if (!actor.isSuperAdmin) throw new DomainError(403, "owner_only", "Only an owner can change console security.");
    await requirePlatformStepUp(actor.userId); // ID-005
    const body = ConsoleSecuritySchema.parse(await request.json());
    const meta = requestMeta(request);
    const me = await prisma.platformUser.findUniqueOrThrow({ where: { id: actor.userId }, select: { mfaEnabledAt: true } });
    const { before, after } = await setConsoleSecurity(body, { userId: actor.userId, isSuperAdmin: actor.isSuperAdmin, mfaOn: !!me.mfaEnabledAt, ip: meta.ip });
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "platform_settings.console_security",
      tenantId: null,
      targetType: "PlatformSetting",
      targetId: "console.security",
      before,
      after,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(after);
  } catch (e) {
    return handleError(e);
  }
}
