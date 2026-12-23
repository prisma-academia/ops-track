import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { transporterCan } from "@/lib/auth/transporter-actor";
import { portalFleet, portalOffers } from "@/lib/fleet/transporter-portal/portal";
import { PartnerShell } from "../_components/partner-shell";
import { OffersBoard, type Option } from "./offers-board";

export const metadata = { title: "Trip offers" };

/** FLT-012 (US-10.3): accept or decline the trips the company offers. */
export default async function PartnerOffersPage() {
  const actor = await requireTransporterPage();
  const [offers, fleet] = await Promise.all([portalOffers(actor), portalFleet(actor)]);
  const note = (x: { active: boolean; blocked: boolean; onTripTo: string | null }) => (!x.active ? "inactive" : x.blocked ? "document expired" : x.onTripTo ? `on a trip to ${x.onTripTo}` : undefined);
  const trucks: Option[] = fleet.trucks.map((t) => ({ id: t.id, label: `${t.plateNumber || t.name}${t.capacityLiters ? ` · ${t.capacityLiters.toLocaleString("en-NG")} L` : ""}`, disabled: !t.active || t.blocked || !!t.onTripTo, note: note(t) }));
  const drivers: Option[] = fleet.drivers.map((d) => ({ id: d.id, label: d.name, disabled: !d.active || d.blocked || !!d.onTripTo, note: note(d) }));
  return (
    <PartnerShell actor={actor} title="Trip offers">
      <OffersBoard pending={offers.pending} answered={offers.answered} trucks={trucks} drivers={drivers} canAnswer={transporterCan(actor, "offers")} />
    </PartnerShell>
  );
}
