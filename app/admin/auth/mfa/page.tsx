import { redirect } from "next/navigation";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AuthLayoutWrapper } from "@/components/auth-layout-wrapper";
import { TENANT_HOME } from "@/lib/workspace/routes";
import { WorkspaceMfaSignIn } from "./sign-in";

export const dynamic = "force-dynamic";

/** ID-005: second step of workspace sign-in for staff who turned two-step sign-in on. */
export default async function WorkspaceMfaPage() {
  const session = await getSession(await readSessionToken("TENANT"));
  if (!session || session.userType !== "TENANT") redirect("/admin/auth/login");
  if (session.scope !== "MFA_PENDING") redirect(session.scope === "MUST_CHANGE_PASSWORD" ? "/admin/auth/change-password" : TENANT_HOME);
  return (
    <AuthLayoutWrapper>
      <Card className="relative w-full max-w-lg gap-6 px-6 py-8 sm:p-12">
        <CardHeader className="gap-2 p-0 text-center">
          <CardTitle className="text-2xl font-medium text-card-foreground">Two-step sign-in</CardTitle>
          <CardDescription>Open your authenticator app and enter the current code for OpsTrack.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <WorkspaceMfaSignIn />
        </CardContent>
      </Card>
    </AuthLayoutWrapper>
  );
}
