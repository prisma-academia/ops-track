import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { loadTenantPageContext } from "@/lib/db/page-context";
import { redirectTransporterIfSignedIn } from "@/lib/auth/transporter-guard";
import { PartnerLoginForm } from "./form";

export const metadata = { title: "Sign in" };

/** FLT-012: the transporter portal sign-in page. */
export default async function PartnerLoginPage() {
  await redirectTransporterIfSignedIn();
  const { tenant } = await loadTenantPageContext();
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <Card className="relative w-full max-w-lg gap-6 px-6 py-8 sm:p-12">
        <CardHeader className="gap-1 p-0 text-center">
          <CardTitle className="text-2xl font-medium">{tenant ? `${tenant.name} transporter portal` : "Transporter portal"}</CardTitle>
          <CardDescription>Your trips, offers, settlements and statements. Sign in with the e-mail you were invited with.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6 p-0">
          <PartnerLoginForm />
        </CardContent>
      </Card>
    </main>
  );
}
