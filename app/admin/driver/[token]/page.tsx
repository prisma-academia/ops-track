import type { Metadata, Viewport } from "next";
import { requireExistingTenant } from "@/lib/auth/tenant-page";
import { DomainError } from "@/lib/api/domain-error";
import { driverTripCard, parseDriverToken, withDriverLink, type DriverTripCard } from "@/lib/fleet/driver-trip";
import { DriverTripApp } from "@/components/fleet/driver-trip-app";

export const metadata: Metadata = { title: "My trip", manifest: "/driver.webmanifest", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f172a" };

function Expired({ message }: { message: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-2 p-6 text-center">
      <h1 className="text-xl font-semibold">Trip link not working</h1>
      <p className="text-muted-foreground">{message}</p>
    </main>
  );
}

/** FLT-011: the driver's trip page (no account; the signed link is the key). */
export default async function DriverTripPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const page = await requireExistingTenant();
  const parsed = parseDriverToken(token);
  // A link only opens on its own workspace's address.
  if (!parsed || !page.tenant || page.tenant.id !== parsed.tenantId) return <Expired message="This trip link has expired or was replaced. Ask dispatch for a new one." />;
  let card: DriverTripCard;
  try {
    card = await withDriverLink(token, (link) => driverTripCard(link));
  } catch (e) {
    if (e instanceof DomainError) return <Expired message={e.message} />;
    throw e;
  }
  return <DriverTripApp token={token} initial={card} />;
}
