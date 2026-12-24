import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { bindTenantPageContext } from "@/lib/db/page-context";
import { peekInvite } from "@/lib/client-portal/members";
import { AcceptInviteForm } from "./form";

export const metadata = { title: "Set your password" };

/** COM-003 (US-11.6): the page an invite or reset e-mail links to. */
export default async function AcceptInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const { tenant } = await bindTenantPageContext("tenant-client");
  const invite = tenant && token && token.length >= 20 && token.length <= 200 ? await peekInvite(tenant.id, token) : null;
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <Card className="relative w-full max-w-lg gap-6 px-6 py-8 sm:p-12">
        <CardHeader className="gap-2 p-0 text-center">
          <CardTitle className="text-2xl font-medium">{invite ? `Welcome, ${invite.fullName}` : "This link doesn't work"}</CardTitle>
          <CardDescription>
            {invite
              ? `Set a password for ${invite.email}${invite.companyName ? ` on ${invite.companyName}'s account` : ""}${tenant ? ` with ${tenant.name}` : ""}.`
              : "It has expired or was already used. Ask your account admin to send a new one."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 p-0">
          {invite && token ? <AcceptInviteForm token={token} /> : null}
          <p className="text-center text-xs text-muted-foreground"><Link href="/auth/login" className="underline">Back to sign in</Link></p>
        </CardContent>
      </Card>
    </main>
  );
}
