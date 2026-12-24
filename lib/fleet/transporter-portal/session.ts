import { clearSessionCookie, readSessionToken, revokeSession } from "@/lib/auth/session";

/** FLT-012: end the transporter portal session on this browser and clear its cookie. */
export async function signOutTransporter(): Promise<void> {
  const token = await readSessionToken("TRANSPORTER");
  if (token) await revokeSession(token);
  await clearSessionCookie("TRANSPORTER");
}
