// Server component (UX-008): composes the station page from server sections
// and three small client islands (ledger figures, recent activity, tank dialogs).
import type { StationLedgerSummary } from "./station-details-model";
import { StationProfileCard } from "./station-profile-card";
import { StationActivitySnapshot } from "./station-activity-snapshot";
import { StationTankOverview } from "./station-tank-overview";
import { TankDialogsProvider } from "./tank-dialogs-provider";

type Num = number | string;

/** The serialised station the page loads (Prisma decimals arrive as strings). */
export type StationDetail = {
  id: string;
  name: string;
  code: string;
  state?: string | null;
  ward?: string | null;
  lga?: string | null;
  location?: string | null;
  latitude?: Num | null;
  longitude?: Num | null;
  altitude?: Num | null;
  imageUrl?: string | null;
  staff?: { firstName?: string | null; lastName?: string | null; email: string }[];
  priceControls?: { productType: string; pricePerLiter: Num; effectiveFrom: string }[];
  tanks: {
    id: string;
    name: string;
    productType: string;
    status?: string | null;
    capacity: Num;
    currentLiters?: Num | null;
    waterLevel?: Num | null;
    temperature?: Num | null;
    dippingSessions?: { closings?: { closingLiters: Num; recordedAt: string }[] }[];
  }[];
  pumps: { id: string; tankId: string; nozzles?: unknown[] }[];
};

export function StationDetailsManager({
  station,
  canEditTank = true,
  initialLedger,
}: {
  station: StationDetail;
  canEditTank?: boolean;
  initialLedger?: StationLedgerSummary;
}) {
  return (
    <div className="space-y-6">
      <StationProfileCard station={station} initialLedger={initialLedger || null} />
      <StationActivitySnapshot stationId={station.id} />
      {/* Only what the dialogs need crosses to the browser. */}
      <TankDialogsProvider station={{ id: station.id, tanks: station.tanks, pumps: station.pumps }} canEditTank={canEditTank}>
        <StationTankOverview station={station} />
      </TankDialogsProvider>
    </div>
  );
}
