import { z } from "zod";
import { requirePlatformActor } from "@/lib/auth/guards";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { confirmMfaSetup } from "@/lib/auth/mfa";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";

export const dynamic = "force-dynamic";
const Body = z.object({ code: z.string().min(6).max(20) });

/** ID-005: confirm enrolment with a first code; returns recovery codes once. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(undefined, { allowMfaEnrolment: true }); // CON-001
    const { code } = Body.parse(await request.json());
    const session = await getSession(await readSessionToken("PLATFORM"));
    if (!session) throw new DomainError(401, "unauthenticated", "Sign in again.");
    const result = await confirmMfaSetup(actor.userId, code, session.id);
    const meta = requestMeta(request);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      action: "auth.mfa_enabled",
      tenantId: null,
      targetType: "PlatformUser",
      targetId: actor.userId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(result);
  } catch (e) {
    return handleError(e, request);
  }
}
