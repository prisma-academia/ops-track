import { readSessionToken, getSession } from "@/lib/auth/session";
import { requireStepUp } from "@/lib/auth/mfa";

/** ID-005: call after requirePlatformActor() on sensitive console actions. */
export async function requirePlatformStepUp(userId: string) {
  const session = await getSession(await readSessionToken("PLATFORM"));
  await requireStepUp(userId, session);
}

/** ID-005: the same for workspace staff with two-step sign-in on (a code on this session in the last 10 minutes). */
export async function requireTenantStepUp(userId: string) {
  const session = await getSession(await readSessionToken("TENANT"));
  await requireStepUp({ type: "TENANT", id: userId }, session);
}
