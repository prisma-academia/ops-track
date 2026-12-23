import { consoleIpAllowed, getConsoleSecurity, mfaRequiredFor } from "@/lib/platform/console-settings";

/**
 * CON-001: the console's access policy, applied by the platform API and page
 * guards after the session is known. Both checks are off until an owner
 * turns them on in Settings.
 *  - IP allowlist: requests from outside the list are refused.
 *  - Two-step sign-in policy: staff it applies to who have not set it up can
 *    only reach My security (and the enrolment API) until they do.
 */
export type ConsoleGate = { ok: true } | { ok: false; reason: "ip_blocked" | "mfa_enrolment" };

export async function consoleGate(
  user: { isSuperAdmin: boolean; mfaEnabledAt: Date | null },
  ip: string | null,
  opts: { allowMfaEnrolment?: boolean } = {},
): Promise<ConsoleGate> {
  const settings = await getConsoleSecurity();
  if (!consoleIpAllowed(settings, ip)) return { ok: false, reason: "ip_blocked" };
  if (!opts.allowMfaEnrolment && !user.mfaEnabledAt && mfaRequiredFor(settings.mfaPolicy, user)) {
    return { ok: false, reason: "mfa_enrolment" };
  }
  return { ok: true };
}
