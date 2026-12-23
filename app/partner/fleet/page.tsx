import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { portalFleet, type PortalDocument } from "@/lib/fleet/transporter-portal/portal";
import { tenantFormatter } from "@/lib/format/tenant";
import { PartnerShell } from "../_components/partner-shell";

export const metadata = { title: "Trucks & drivers" };

type Fmt = Awaited<ReturnType<typeof tenantFormatter>>;

function DocList({ docs, f }: { docs: PortalDocument[]; f: Fmt }) {
  if (!docs.length) return <span className="text-muted-foreground">No documents on file</span>;
  return (
    <ul className="grid gap-0.5">
      {docs.map((d) => (
        <li key={d.type} className={d.status === "expired" ? "text-destructive" : d.status === "expiring" ? "text-amber-700 dark:text-amber-300" : ""}>
          {d.label}: {d.status === "expired" ? `expired ${f.date(d.expiresAt)}${d.blocking ? " (blocks dispatch)" : ""}` : d.status === "expiring" ? `${d.daysLeft} days left` : `valid to ${f.date(d.expiresAt)}`}
        </li>
      ))}
    </ul>
  );
}

/** FLT-012 (US-10.3): the transporter's trucks and drivers as the company has them on file, with document status. */
export default async function PartnerFleetPage() {
  const actor = await requireTransporterPage();
  const [fleet, f] = await Promise.all([portalFleet(actor), tenantFormatter(actor.tenantId)]);
  return (
    <PartnerShell actor={actor} title="Trucks & drivers">
      <p className="text-sm text-muted-foreground">An expired driver&apos;s licence, insurance or road-worthiness certificate stops the truck or driver being given a trip. Send renewed documents to the dispatch team so they can update them.</p>
      <section className="rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Trucks ({fleet.trucks.length})</h2></header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Truck</th><th className="px-4 py-2 text-right">Capacity</th><th className="px-4 py-2">Now</th><th className="px-4 py-2">Documents</th></tr></thead>
            <tbody className="divide-y divide-border">
              {fleet.trucks.length === 0 ? <tr><td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">No trucks on file.</td></tr> : null}
              {fleet.trucks.map((t) => (
                <tr key={t.id} className="align-top">
                  <td className="px-4 py-2"><p className="font-medium">{t.plateNumber || t.name}</p><p className="text-xs text-muted-foreground">{[t.name !== t.plateNumber ? t.name : null, t.truckType].filter(Boolean).join(" · ")}</p></td>
                  <td className="px-4 py-2 text-right tabular-nums">{t.capacityLiters ? f.litres(t.capacityLiters, 0) : "—"}</td>
                  <td className="px-4 py-2">{!t.active ? "Inactive" : t.onTripTo ? `On a trip to ${t.onTripTo}` : t.blocked ? "Can't be dispatched" : "Available"}</td>
                  <td className="px-4 py-2 text-xs"><DocList docs={t.documents} f={f} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Drivers ({fleet.drivers.length})</h2></header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Driver</th><th className="px-4 py-2">Now</th><th className="px-4 py-2">Documents</th></tr></thead>
            <tbody className="divide-y divide-border">
              {fleet.drivers.length === 0 ? <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">No drivers on file.</td></tr> : null}
              {fleet.drivers.map((d) => (
                <tr key={d.id} className="align-top">
                  <td className="px-4 py-2"><p className="font-medium">{d.name}</p>{d.phone ? <p className="text-xs text-muted-foreground">{d.phone}</p> : null}</td>
                  <td className="px-4 py-2">{!d.active ? "Inactive" : d.onTripTo ? `On a trip to ${d.onTripTo}` : d.blocked ? "Can't be dispatched" : "Available"}</td>
                  <td className="px-4 py-2 text-xs">
                    <DocList docs={d.documents} f={f} />
                    {!d.documents.some((x) => x.type === "DRIVER_LICENCE") && d.licenceExpiry ? <p className="mt-0.5 text-muted-foreground">Licence expiry on record: {f.date(d.licenceExpiry)}</p> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </PartnerShell>
  );
}
