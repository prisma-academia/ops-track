import { StoreButtons } from "@/components/landing-page/store-buttons";
import { Badge } from "@/components/ui/badge";

export function DownloadAppSection() {
  return (
    <section id="download" className="bg-background py-16 md:py-24">
      <div className="max-w-7xl mx-auto sm:px-16 px-4 flex flex-col gap-10">
        <div className="flex flex-col gap-4 items-center">
          <Badge
            variant="outline"
            className="text-sm h-auto py-1 px-3 border-0 outline outline-border"
          >
            Download app
          </Badge>
        </div>
        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div>
            <h2 className="mb-4 sm:text-4xl text-2xl font-medium text-foreground max-w-xl">
              Take OpsTrack with you in the field.
            </h2>
            <p className="mb-8 max-w-lg text-sm text-muted-foreground">
              Track trucks, stations, transport, and tanks from your phone. Coming soon to the App Store and Google Play.
            </p>
            <StoreButtons href="/mobile-app" />
          </div>
          <div className="flex justify-center lg:justify-end">
            <img
              src="/assets/images/opstrack-mobile-app-2.png"
              alt="OpsTrack mobile app login screen"
              width={698}
              height={1024}
              className="h-auto w-auto max-h-[240px] sm:max-h-[280px] lg:max-h-[320px] object-contain"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
