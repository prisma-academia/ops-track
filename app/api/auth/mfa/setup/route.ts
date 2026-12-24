import { requirePlatformActor } from "@/lib/auth/guards";
import { startMfaSetup } from "@/lib/auth/mfa";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";

export const dynamic = "force-dynamic";

/** ID-005: begin authenticator enrolment for the signed-in staff member. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requirePlatformActor(undefined, { allowMfaEnrolment: true }); // CON-001
    return ok(await startMfaSetup(actor.userId));
  } catch (e) {
    return handleError(e, request);
  }
}
