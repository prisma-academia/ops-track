import { PERMISSIONS } from "@/lib/auth/guards";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { ConsoleSecuritySchema, getConsoleSecurity, setConsoleSecurity, staffMfaOn } from "@/lib/platform/console-settings";

export const dynamic = "force-dynamic";

/** CON-001: the console's two-step sign-in policy and IP allowlist. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async () => getConsoleSecurity(0),
});

/** Owners only, with a fresh two-step code: this decides who can reach the console. */
export const PUT = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: ConsoleSecuritySchema,
  handler: async ({ actor, body, meta }) => {
    if (!actor.isSuperAdmin) throw new DomainError(403, "owner_only", "Only an owner can change console security.");
    await requirePlatformStepUp(actor.userId); // ID-005
    const { before, after } = await setConsoleSecurity(body, { userId: actor.userId, isSuperAdmin: actor.isSuperAdmin, mfaOn: await staffMfaOn(actor.userId), ip: meta.ip });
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
    return after;
  },
});
