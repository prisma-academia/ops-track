// Server component: the station profile card (photo, manager, location, prices, money).
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Cloud, Droplet, Flame, Image as ImageIcon, Landmark, MapPin, Pencil, Store, User } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  PRODUCTS,
  latestPrices,
  managerNames,
  naira,
  stationAddress,
  stationGps,
  type StationLedgerSummary,
} from "./station-details-model";
import { StationLedgerFigures } from "./station-ledger-figures";
import type { StationDetail } from "./station-details-manager";

const PRODUCT_ICONS: Record<string, ReactNode> = {
  PMS: <Flame size={16} className="text-rose-500" />,
  AGO: <Droplet size={16} className="text-amber-500" />,
  DPK: <Droplet size={16} className="text-blue-500" />,
  LPG: <Cloud size={16} className="text-slate-500" />,
};

function InfoItem({ icon, label, children, className }: { icon: ReactNode; label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className ?? "flex items-center gap-3"}>
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">{icon}</div>
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
        {children}
      </div>
    </div>
  );
}

export function StationProfileCard({
  station,
  initialLedger,
}: {
  station: StationDetail;
  initialLedger: StationLedgerSummary | null;
}) {
  const prices = latestPrices(station.priceControls);
  const gps = stationGps(station);

  return (
    <Card className="">
      <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-stone-200 pb-4 dark:border-stone-800">
        <Button variant="outline" size="icon" asChild className="h-10 w-10 shrink-0">
          <Link href="/admin/station/stations">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <Button variant="outline" asChild className="shrink-0 gap-2">
          <Link href={`/admin/station/stations/${station.id}/edit`}>
            <Pencil className="h-4 w-4" />
            Edit Station
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-4 lg:items-stretch">
          {station.imageUrl ? (
            <div className="relative min-h-40 overflow-hidden rounded-lg border border-stone-200 bg-muted dark:border-stone-800 lg:col-span-1">
              {/* eslint-disable-next-line @next/next/no-img-element -- uploaded photos come from any host */}
              <img src={station.imageUrl} alt={station.name} className="absolute inset-0 h-full w-full object-cover" />
            </div>
          ) : (
            <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-stone-300 bg-muted/20 p-4 text-center text-muted-foreground dark:border-stone-700 lg:col-span-1">
              <div className="flex size-11 items-center justify-center rounded-full border border-border/50 bg-muted/80 text-muted-foreground/70">
                <ImageIcon size={22} />
              </div>
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-foreground/80">No station image</p>
                <p className="text-xs text-muted-foreground">Upload a photo via Edit Station</p>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-4 lg:col-span-3">
            <div className="min-w-0">
              <h2 className="truncate text-xl font-semibold text-foreground">{station.name}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Station overview</p>
            </div>
            <div className="grid grid-cols-1 content-center gap-4 sm:grid-cols-3">
              <InfoItem icon={<User size={16} />} label="Station Manager">
                <p className="truncate font-semibold text-foreground">{managerNames(station.staff)}</p>
              </InfoItem>
              <InfoItem icon={<Landmark size={16} />} label="State">
                <p className="truncate font-semibold text-foreground">{station.state || "N/A"}</p>
              </InfoItem>
              <InfoItem icon={<MapPin size={16} />} label="Address">
                <p className="truncate text-xs font-semibold text-foreground">{stationAddress(station)}</p>
              </InfoItem>
              <InfoItem icon={<Store size={16} />} label="Station Code">
                <Badge variant="outline" className="mt-0.5 h-5 bg-background px-2 py-0.5 font-mono text-xs">{station.code}</Badge>
              </InfoItem>
              {gps && (
                <InfoItem icon={<MapPin size={16} />} label="GPS" className="flex items-center gap-3 sm:col-span-2">
                  <p className="truncate font-mono text-xs font-semibold text-foreground">{gps}</p>
                </InfoItem>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 border-t border-dashed border-stone-200 pt-4 sm:grid-cols-2 dark:border-stone-800">
          <div className="space-y-3">
            {PRODUCTS.map((product) => {
              const price = prices[product];
              return (
                <div key={product} className="flex items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    {PRODUCT_ICONS[product]}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold uppercase tracking-wider text-muted-foreground">{product} Price</p>
                    <p className="font-mono font-semibold text-foreground">
                      {price != null ? `${naira(Number(price))} / L` : "—"}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          <StationLedgerFigures stationId={station.id} initialLedger={initialLedger} />
        </div>
      </CardContent>
    </Card>
  );
}
