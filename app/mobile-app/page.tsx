import Link from "next/link";
import { ArrowLeft, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StoreButtons } from "@/components/landing-page/store-buttons";
import { COMPANY_EMAIL } from "@/lib/branding";

export const metadata = { title: "Mobile app — coming soon" };

export default function MobileAppPage() {
  return (
    <main className="mx-auto flex min-h-svh max-w-3xl flex-col items-center justify-center gap-8 px-6 py-16 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl border bg-card">
        <Smartphone className="size-6" />
      </span>
      <div className="flex flex-col items-center gap-4">
        <Badge variant="outline" className="h-auto border-0 px-3 py-1 text-sm outline outline-border">
          Coming soon
        </Badge>
        <h1 className="text-4xl font-medium sm:text-5xl">The OpsTrack mobile app is launching soon</h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          We are putting the finishing touches on the app for stations and fleets. Until it reaches the
          App Store and Google Play, you can request the Android APK when you onboard.
        </p>
      </div>
      <StoreButtons href="/mobile-app" />
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button asChild className="rounded-full">
          <Link href="/auth/register">Onboard now</Link>
        </Button>
        <Button asChild variant="outline" className="rounded-full">
          <a href={`mailto:${COMPANY_EMAIL}?subject=Request%20for%20the%20OpsTrack%20APK`}>Request the APK</a>
        </Button>
      </div>
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Back to home
      </Link>
    </main>
  );
}
