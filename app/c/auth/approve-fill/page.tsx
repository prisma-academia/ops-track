import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { bindTenantPageContext } from "@/lib/db/page-context";
import { peekFillApproveLink, type FillLinkView } from "@/lib/commercial/fill-approve-link";
import { formatDateTime, formatLitres, formatMoney } from "@/lib/format";
import { tenantFormatPrefs } from "@/lib/format/tenant";
import { ApproveFillForm } from "./form";

export const metadata = { title: "Approve a fill" };

const CLOSED: Record<Exclude<FillLinkView["state"], "open">, string> = {
  used: "This link has already been used.",
  expired: "This request has expired. Ask the station to send it again.",
  decided: "This fill has already been decided, by someone on your account, in the portal or by the station.",
  revoked: "This link no longer works: you can no longer approve fills on this account. Ask your account admin.",
};

/**
 * COM-002: the page a fill approve link opens (e-mail or WhatsApp). No
 * sign-in: the token is the proof, it works once and only until the request
 * expires. Outside the (auth) group so a signed-in owner can use it too.
 */
export default async function ApproveFillPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const { tenant } = await bindTenantPageContext("tenant-client");
  const ok = tenant && token && token.length >= 20 && token.length <= 200;
  const link = ok ? await peekFillApproveLink(tenant.id, token) : null;
  const timeZone = tenant ? (await tenantFormatPrefs(tenant.id)).timeZone : undefined;
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <Card className="relative w-full max-w-lg gap-6 px-6 py-8 sm:p-12">
        <CardHeader className="gap-2 p-0 text-center">
          <CardTitle className="text-2xl font-medium">{link ? `${link.fill.driverName} is waiting at ${link.fill.stationName}` : "This link doesn't work"}</CardTitle>
          <CardDescription>
            {link
              ? `${link.companyName ?? "Your account"}${tenant ? ` with ${tenant.name}` : ""}`
              : "It isn't a link of this workspace. Open the fill from your client portal instead."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 p-0">
          {link ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border p-4 text-sm">
              <dt className="text-muted-foreground">Vehicle</dt><dd className="font-mono">{link.fill.plateNumber}</dd>
              <dt className="text-muted-foreground">Fuel</dt><dd className="tabular-nums">{formatLitres(link.fill.liters)} {link.fill.productType}</dd>
              <dt className="text-muted-foreground">Price</dt><dd className="tabular-nums">{formatMoney(link.fill.pricePerLiter)} / L</dd>
              <dt className="text-muted-foreground">Amount</dt><dd className="font-semibold tabular-nums">{formatMoney(link.fill.totalAmount)}</dd>
              <dt className="text-muted-foreground">Asked</dt><dd>{formatDateTime(link.fill.requestedAt, timeZone)}</dd>
              <dt className="text-muted-foreground">Link works until</dt><dd>{formatDateTime(link.expiresAt, timeZone)}</dd>
              {link.sentTo ? <><dt className="text-muted-foreground">Sent to</dt><dd>{link.sentTo}</dd></> : null}
            </dl>
          ) : null}
          {link && link.state === "open" && token ? <ApproveFillForm token={token} /> : null}
          {link && link.state !== "open" ? <p role="status" className="text-center text-sm text-muted-foreground">{CLOSED[link.state]}</p> : null}
          <p className="text-center text-xs text-muted-foreground"><Link href="/dashboard" className="underline">Open the client portal</Link></p>
        </CardContent>
      </Card>
    </main>
  );
}
