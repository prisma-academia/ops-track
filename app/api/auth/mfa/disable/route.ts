import { z } from "zod";
import { requirePlatformActor } from "@/lib/auth/guards";
import { checkMfa, disableMfa } from "@/lib/auth/mfa";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { getConsoleSecurity, mfaRequiredFor } from "@/lib/platform/console-settings";

export const dynamic = "force-dynamic";
const Body = z.object({ code: z.string().max(20).optional(), recoveryCode: z.string().max(40).optional() });

/** ID-005: turn off your own authenticator; needs a current code. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor();
    const body = Body.parse(await request.json());
    // CON-001: the console's two-step policy can make it mandatory.
    if (mfaRequiredFor((await getConsoleSecurity()).mfaPolicy, actor)) {
      throw new DomainError(409, "mfa_required_by_policy", "Two-step sign-in is required for your account, so it can't be turned off.");
    }
    if (!(await checkMfa(actor.userId, body))) throw new DomainError(401, "mfa_invalid", "That code did not match.");
    await disableMfa(actor.userId);
    const meta = requestMeta(request);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "auth.mfa_disabled",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: actor.userId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ disabled: true });
  } catch (e) {
    return handleError(e, request);
  }
}
