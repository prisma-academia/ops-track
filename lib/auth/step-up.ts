import { readSessionToken, getSession } from "@/lib/auth/session";
import { requireStepUp } from "@/lib/auth/mfa";

/** ID-005: call after requirePlatformActor() on sensitive console actions. */
export async function requirePlatformStepUp(userId: string) {
  const session = await getSession(await readSessionToken("PLATFORM"));
  await requireStepUp(userId, session);
}
