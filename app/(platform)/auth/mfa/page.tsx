import { redirect } from "next/navigation";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { MfaSignIn } from "./sign-in";

/** ID-005: second step of console sign-in. */
export default async function MfaPage() {
  const session = await getSession(await readSessionToken("PLATFORM"));
  if (!session || session.userType !== "PLATFORM") redirect("/auth/login");
  if (session.scope !== "MFA_PENDING") redirect(session.scope === "MUST_CHANGE_PASSWORD" ? "/auth/change-password" : "/dashboard");
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Two-step sign-in</h1>
        <p className="mt-1 text-sm text-muted-foreground">Open your authenticator app and enter the current code for OpsTrack.</p>
        <div className="mt-6">
          <MfaSignIn />
        </div>
      </div>
    </main>
  );
}
