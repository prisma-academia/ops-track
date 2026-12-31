import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import Footer from "@/components/landing-page/footer";
import { ModuleTile } from "@/components/landing-page/mobile-app/module-tile";
import { MOBILE_MODULES } from "@/components/landing-page/mobile-app/modules";
import Navbar, { type NavLinkItem } from "@/components/landing-page/navbar";
import { Button } from "@/components/ui/button";
import { COMPANY_EMAIL, STORE_ICONS } from "@/lib/branding";

export const metadata: Metadata = {
  title: "Mobile app — coming soon",
  description:
    "The OpsTrack mobile app for filling stations is coming to the App Store and Google Play. Request the Android APK to start early.",
};

const NAV_DATA: NavLinkItem[] = [
  { name: "Home", href: "/" },
  { name: "Pricing", href: "/#pricing" },
  { name: "FAQs", href: "/#faq" },
  { name: "Contact", href: "/#contact" },
  { name: "Register", href: "/auth/register" },
];

const APK_REQUEST_HREF = `mailto:${COMPANY_EMAIL}?subject=Request%20for%20the%20OpsTrack%20APK`;

const EARLY_ACCESS_STEPS = [
  {
    title: "Onboard your company",
    description: "Register your company so your stations and team have an OpsTrack account.",
  },
  {
    title: "Request the APK",
    description: "Email us and we will reply with the Android install file.",
  },
  {
    title: "Sign in at the station",
    description: "Install the app on an Android phone and sign in with your OpsTrack account.",
  },
];

const DIPPING = MOBILE_MODULES[1];

export default function MobileAppPage() {
  return (
    <>
      <Navbar navData={NAV_DATA} />
      <main className="-mt-20 overflow-x-clip">
        {/* `dark` keeps the tokens legible on the brand navy in both themes. */}
        <section className="dark overflow-hidden bg-[#000e2d] text-white">
          <div className="mx-auto grid max-w-7xl items-center gap-14 px-4 pt-32 sm:px-16 lg:grid-cols-[1.15fr_1fr] lg:gap-10 lg:pt-36">
            <div className="flex flex-col items-start lg:pb-24">
              <h1 className="max-w-xl text-4xl font-medium tracking-tight text-balance sm:text-5xl lg:text-6xl">
                Your station, on your phone. Coming soon.
              </h1>
              <p className="mt-6 max-w-lg text-lg text-pretty text-white/75">
                Record dips, waybills, expenses and daily sales from the forecourt. We are finishing the
                store release now, and you can start on Android today with the APK.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild className="h-auto rounded-full px-6 py-3.5">
                  <a href={APK_REQUEST_HREF}>Request the APK</a>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="h-auto rounded-full border-white/40 bg-transparent px-6 py-3.5 text-white hover:bg-white/10 hover:text-white dark:border-white/40 dark:bg-transparent dark:hover:bg-white/10"
                >
                  <Link href="/auth/register">Onboard now</Link>
                </Button>
              </div>
              <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-white/75">
                <span>Coming soon to</span>
                <span className="flex items-center gap-2 font-medium text-white">
                  <Image src={STORE_ICONS.appStore} alt="" width={22} height={22} className="size-5.5 object-contain invert" />
                  App Store
                </span>
                <span className="flex items-center gap-2 font-medium text-white">
                  <Image src={STORE_ICONS.playStore} alt="" width={22} height={22} className="size-5.5 object-contain" />
                  Google Play
                </span>
              </div>
            </div>
            <div className="flex animate-in justify-center self-end duration-700 ease-out slide-in-from-bottom-16 motion-reduce:animate-none lg:justify-end">
              {/* Transparent PNG: the ratio trims the empty space above the phone. */}
              <Image
                src="/assets/images/opstrack-mobile-app-2.png"
                alt="OpsTrack mobile app login screen"
                width={1024}
                height={1536}
                sizes="(min-width: 480px) 440px, 100vw"
                preload
                className="aspect-[1024/1345] w-full max-w-[440px] object-cover object-bottom"
              />
            </div>
          </div>
        </section>

        <section className="py-16 md:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-16">
            <h2 className="max-w-xl text-3xl font-medium text-balance sm:text-4xl">
              The daily station work, without the paper
            </h2>
            <ul className="mt-12 grid gap-x-16 sm:grid-cols-2">
              {MOBILE_MODULES.map((module) => (
                <li key={module.title} className="flex gap-5 border-t py-8">
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border bg-white">
                    <Image src={module.icon} alt="" width={30} height={30} />
                  </span>
                  <div>
                    <h3 className="text-lg font-medium">{module.title}</h3>
                    <p className="mt-1 max-w-sm text-pretty text-muted-foreground">{module.description}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="bg-muted py-16 md:py-24">
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-16 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2 className="max-w-md text-3xl font-medium text-balance sm:text-4xl">
                No signal at the station? Keep recording.
              </h2>
              <p className="mt-5 max-w-lg text-lg text-pretty text-muted-foreground">
                Entries save on the phone first and sync when the connection returns. Each tile shows how
                many records are still waiting, so you always know what has reached head office.
              </p>
            </div>
            <div className="grid max-w-md grid-cols-2 gap-4 sm:gap-6 lg:justify-self-end">
              <figure>
                <ModuleTile module={DIPPING} waiting={3} className="p-5" />
                <figcaption className="mt-3 text-sm text-muted-foreground">
                  Offline: three dips saved on the phone
                </figcaption>
              </figure>
              <figure>
                <ModuleTile module={DIPPING} className="p-5" />
                <figcaption className="mt-3 text-sm text-muted-foreground">
                  Back online: everything is synced
                </figcaption>
              </figure>
            </div>
          </div>
        </section>

        <section className="py-16 md:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-16">
            <h2 className="max-w-xl text-3xl font-medium text-balance sm:text-4xl">
              Start on Android before the store release
            </h2>
            <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
              {EARLY_ACCESS_STEPS.map((step, index) => (
                <li key={step.title}>
                  <span className="flex size-9 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <h3 className="mt-4 text-lg font-medium">{step.title}</h3>
                  <p className="mt-1 max-w-xs text-pretty text-muted-foreground">{step.description}</p>
                </li>
              ))}
            </ol>
            <p className="mt-12 text-sm text-muted-foreground">
              On iPhone? The app will be available when it reaches the App Store.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
