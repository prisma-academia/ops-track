"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";

type Kind = "DEPOT" | "STATION" | "CUSTOMER_SITE" | "OTHER";
export type PlaceRow = { id: string; kind: Kind; name: string; aliases: string[]; state: string | null; active: boolean; tripsFrom: number; tripsTo: number };
export type LaneRow = {
  id: string;
  origin: string;
  destination: string;
  distanceKm: number | null;
  standardTransitHours: number | null;
  trips: number;
  rates: { id: string; transporter: string | null; productType: string | null; ratePerLiter: number; effectiveFrom: string; effectiveTo: string | null }[];
};
type Cluster = { key: string; name: string; spellings: { text: string; trips: number }[]; trips: number; existingLocationId: string | null };
type Proposal = { destinations: Cluster[]; depots: Cluster[] };

const KIND_LABEL: Record<Kind, string> = { DEPOT: "Depot", STATION: "Station", CUSTOMER_SITE: "Customer site", OTHER: "Other" };
const PRODUCTS = ["PMS", "AGO", "DPK", "LPG"] as const;
const select = "h-9 rounded-md border bg-background px-2 text-sm";
const TABS = [
  { id: "places", label: "Places" },
  { id: "lanes", label: "Lanes & rates" },
  { id: "review", label: "Review older trips" },
] as const;

export function PlacesManager({ places, lanes, transporters, unlinkedTrips, canEdit }: { places: PlaceRow[]; lanes: LaneRow[]; transporters: { id: string; name: string }[]; unlinkedTrips: number; canEdit: boolean }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>(unlinkedTrips > 0 && places.length === 0 ? "review" : "places");
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Master data" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`rounded-md border px-3 py-1.5 text-sm ${tab === t.id ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
          >
            {t.label}
            {t.id === "review" && unlinkedTrips > 0 ? ` (${unlinkedTrips})` : ""}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "places" ? <PlacesTab places={places} canEdit={canEdit} /> : null}
        {tab === "lanes" ? <LanesTab places={places} lanes={lanes} transporters={transporters} canEdit={canEdit} /> : null}
        {tab === "review" ? <ReviewTab places={places} unlinkedTrips={unlinkedTrips} canEdit={canEdit} /> : null}
      </div>
    </div>
  );
}

function PlacesTab({ places, canEdit }: { places: PlaceRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("STATION");
  const [state, setState] = useState("");
  const [pending, setPending] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    const res = await apiPost("/api/tenant/fleet/locations", { name, kind, ...(state.trim() ? { state: state.trim() } : {}) });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`${name} added.`);
    setName("");
    setState("");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      {canEdit ? (
        <form onSubmit={add} className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm">
            <span>Name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} placeholder="e.g. Kano Road station" className="w-64" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>Kind</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={select}>
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>State (optional)</span>
            <Input value={state} onChange={(e) => setState(e.target.value)} maxLength={60} className="w-40" />
          </label>
          <Button type="submit" size="sm" disabled={pending || name.trim().length < 2} aria-busy={pending}>{pending ? "Adding…" : "Add place"}</Button>
        </form>
      ) : null}
      {places.length === 0 ? (
        <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">No places yet. They are created as trips are dispatched, or from the review of older trips.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">Places</caption>
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-3">Place</th>
                <th scope="col" className="p-3">Kind</th>
                <th scope="col" className="p-3">Other spellings</th>
                <th scope="col" className="p-3 text-right">Trips from</th>
                <th scope="col" className="p-3 text-right">Trips to</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {places.map((p) => (
                <tr key={p.id} className={p.active ? "" : "text-muted-foreground"}>
                  <td className="p-3 font-medium">{p.name}{p.state ? <span className="block text-xs font-normal text-muted-foreground">{p.state}</span> : null}</td>
                  <td className="p-3">{KIND_LABEL[p.kind]}</td>
                  <td className="p-3 text-xs text-muted-foreground">{p.aliases.length ? p.aliases.slice(0, 6).join(", ") + (p.aliases.length > 6 ? ` +${p.aliases.length - 6}` : "") : "—"}</td>
                  <td className="p-3 text-right tabular-nums">{p.tripsFrom}</td>
                  <td className="p-3 text-right tabular-nums">{p.tripsTo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LanesTab({ places, lanes, transporters, canEdit }: { places: PlaceRow[]; lanes: LaneRow[]; transporters: { id: string; name: string }[]; canEdit: boolean }) {
  const router = useRouter();
  const active = places.filter((p) => p.active);
  const [originId, setOriginId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [distanceKm, setDistanceKm] = useState("");
  const [hours, setHours] = useState("");
  const [pending, setPending] = useState(false);
  const [rateFor, setRateFor] = useState<string | null>(null);

  async function addLane(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    const res = await apiPost<{ tripsLinked: number }>("/api/tenant/fleet/lanes", { originId, destinationId, ...(distanceKm ? { distanceKm } : {}), ...(hours ? { standardTransitHours: hours } : {}) });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(res.data?.tripsLinked ? `Lane added; ${res.data.tripsLinked} earlier trip(s) linked to it.` : "Lane added.");
    setOriginId("");
    setDestinationId("");
    setDistanceKm("");
    setHours("");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      {canEdit ? (
        <form onSubmit={addLane} className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
          <label className="flex flex-col gap-1 text-sm">
            <span>From</span>
            <select value={originId} onChange={(e) => setOriginId(e.target.value)} required className={select}>
              <option value="">Choose…</option>
              {active.map((p) => <option key={p.id} value={p.id}>{p.name} ({KIND_LABEL[p.kind]})</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>To</span>
            <select value={destinationId} onChange={(e) => setDestinationId(e.target.value)} required className={select}>
              <option value="">Choose…</option>
              {active.filter((p) => p.id !== originId).map((p) => <option key={p.id} value={p.id}>{p.name} ({KIND_LABEL[p.kind]})</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>Distance (km)</span>
            <Input type="number" inputMode="decimal" min={0} step="0.1" value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} className="w-28" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>Normal transit (hours)</span>
            <Input type="number" inputMode="decimal" min={0} step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} className="w-28" />
          </label>
          <Button type="submit" size="sm" disabled={pending || !originId || !destinationId} aria-busy={pending}>{pending ? "Adding…" : "Add lane"}</Button>
        </form>
      ) : null}
      {lanes.length === 0 ? (
        <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">No lanes yet. Add one between a depot and a destination to give it a rate card.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {lanes.map((l) => (
            <li key={l.id} className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">{l.origin} → {l.destination}</p>
                <p className="text-xs text-muted-foreground">
                  {[l.distanceKm !== null ? `${l.distanceKm} km` : null, l.standardTransitHours !== null ? `${l.standardTransitHours} h normal transit` : null, `${l.trips} trip${l.trips === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
                </p>
              </div>
              {l.rates.length ? (
                <table className="mt-3 w-full text-sm">
                  <caption className="sr-only">Rates on {l.origin} to {l.destination}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr><th scope="col" className="py-1">Transporter</th><th scope="col" className="py-1">Product</th><th scope="col" className="py-1 text-right">Rate</th><th scope="col" className="py-1 text-right">From</th><th scope="col" className="py-1 text-right">To</th></tr>
                  </thead>
                  <tbody>
                    {l.rates.map((r) => (
                      <tr key={r.id}>
                        <td className="py-1">{r.transporter ?? "Default (any transporter)"}</td>
                        <td className="py-1">{r.productType ?? "Any"}</td>
                        <td className="py-1 text-right tabular-nums">{formatMoney(r.ratePerLiter)}/L</td>
                        <td className="py-1 text-right tabular-nums">{r.effectiveFrom}</td>
                        <td className="py-1 text-right tabular-nums">{r.effectiveTo ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">No rate card yet: dispatch will ask for the rate.</p>
              )}
              {canEdit ? (
                rateFor === l.id ? (
                  <RateCardForm laneId={l.id} transporters={transporters} onDone={() => { setRateFor(null); router.refresh(); }} onCancel={() => setRateFor(null)} />
                ) : (
                  <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setRateFor(l.id)}>Add a rate</Button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RateCardForm({ laneId, transporters, onDone, onCancel }: { laneId: string; transporters: { id: string; name: string }[]; onDone: () => void; onCancel: () => void }) {
  const [transporterId, setTransporterId] = useState("");
  const [productType, setProductType] = useState("");
  const [rate, setRate] = useState("");
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [pending, setPending] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    const res = await apiPost(`/api/tenant/fleet/lanes/${laneId}/rate-cards`, { transporterId: transporterId || null, productType: productType || null, ratePerLiter: rate, effectiveFrom: from });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success("Rate saved. A newer rate for the same transporter and product closes the one before.");
    onDone();
  }

  return (
    <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-3 border-t pt-3">
      <label className="flex flex-col gap-1 text-sm">
        <span>Transporter</span>
        <select value={transporterId} onChange={(e) => setTransporterId(e.target.value)} className={select}>
          <option value="">Default (any transporter)</option>
          {transporters.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>Product</span>
        <select value={productType} onChange={(e) => setProductType(e.target.value)} className={select}>
          <option value="">Any</option>
          {PRODUCTS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>Rate (₦/L)</span>
        <Input type="number" inputMode="decimal" min={0} step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} required className="w-28" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span>From</span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required className="h-9 rounded-md border bg-background px-3" />
      </label>
      <Button type="submit" size="sm" disabled={pending || !(Number(rate) > 0)} aria-busy={pending}>{pending ? "Saving…" : "Save rate"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={pending}>Cancel</Button>
    </form>
  );
}

type Draft = Cluster & { include: boolean; editedName: string };

function ReviewTab({ places, unlinkedTrips, canEdit }: { places: PlaceRow[]; unlinkedTrips: number; canEdit: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [groups, setGroups] = useState<{ destinations: Draft[]; depots: Draft[] } | null>(null);
  const [destKind, setDestKind] = useState<Kind>("STATION");
  const [applying, setApplying] = useState<"destinations" | "depots" | null>(null);
  const placeName = new Map(places.map((p) => [p.id, p.name]));

  const toDraft = (c: Cluster): Draft => ({ ...c, include: true, editedName: c.name });

  async function load() {
    setLoading(true);
    const res = await apiGet<Proposal>("/api/tenant/fleet/locations/clusters");
    setLoading(false);
    if (res.error || !res.data) { toast.error(res.error?.message ?? "Couldn't load the spellings."); return; }
    setGroups({ destinations: res.data.destinations.map(toDraft), depots: res.data.depots.map(toDraft) });
  }

  const update = (which: "destinations" | "depots", i: number, patch: Partial<Draft>) =>
    setGroups((g) => (g ? { ...g, [which]: g[which].map((c, j) => (j === i ? { ...c, ...patch } : c)) } : g));

  async function apply(which: "destinations" | "depots") {
    if (!groups) return;
    const chosen = groups[which].filter((c) => c.include && c.editedName.trim().length >= 2);
    if (!chosen.length) { toast.error("Tick at least one group."); return; }
    setApplying(which);
    const res = await apiPost<{ locations: number; trips: number }>("/api/tenant/fleet/locations/clusters", {
      kind: which === "depots" ? "DEPOT" : destKind,
      clusters: chosen.map((c) => ({ name: c.editedName.trim(), spellings: c.spellings.map((s) => s.text), locationId: c.existingLocationId })),
    });
    setApplying(null);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`${res.data?.locations ?? 0} place(s) saved, ${res.data?.trips ?? 0} trip(s) linked.`);
    setGroups(null);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {unlinkedTrips > 0 ? `${unlinkedTrips} older trip(s) have a destination typed as free text and no place.` : "Every trip is linked to a place."} Spellings of the same place are grouped; the most used spelling names the group. Check the groups, correct the names, untick anything that is wrongly grouped, then apply. Every spelling is kept so it is recognised next time.
      </p>
      {canEdit ? (
        <div>
          <Button type="button" size="sm" variant="outline" onClick={load} disabled={loading} aria-busy={loading}>{loading ? "Grouping…" : groups ? "Group again" : "Group the spellings"}</Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">You need fleet settings access to review places.</p>
      )}
      {groups ? (
        <>
          {(["destinations", "depots"] as const).map((which) => (
            <section key={which} aria-labelledby={`h-${which}`} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id={`h-${which}`} className="text-base font-semibold">{which === "destinations" ? "Destinations" : "Source depots"} ({groups[which].length})</h2>
                <div className="flex items-center gap-2">
                  {which === "destinations" ? (
                    <label className="flex items-center gap-2 text-sm">
                      <span>Save new ones as</span>
                      <select value={destKind} onChange={(e) => setDestKind(e.target.value as Kind)} className={select}>
                        {(["STATION", "CUSTOMER_SITE", "OTHER"] as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                      </select>
                    </label>
                  ) : null}
                  <Button type="button" size="sm" onClick={() => apply(which)} disabled={applying !== null || !groups[which].some((c) => c.include)} aria-busy={applying === which}>
                    {applying === which ? "Applying…" : "Apply ticked groups"}
                  </Button>
                </div>
              </div>
              {groups[which].length === 0 ? (
                <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Nothing to review.</p>
              ) : (
                <ul className="flex flex-col divide-y rounded-xl border bg-card">
                  {groups[which].map((c, i) => (
                    <li key={`${c.key}-${i}`} className="flex flex-wrap items-start gap-3 p-3">
                      <input type="checkbox" aria-label={`Include ${c.editedName}`} checked={c.include} onChange={(e) => update(which, i, { include: e.target.checked })} className="mt-2.5 size-4" />
                      <div className="flex min-w-64 flex-1 flex-col gap-1">
                        <Input aria-label="Place name" value={c.editedName} onChange={(e) => update(which, i, { editedName: e.target.value })} maxLength={120} className="max-w-sm" />
                        <p className="text-xs text-muted-foreground">
                          {c.spellings.map((s) => `${s.text} (${s.trips})`).join(" · ")}
                        </p>
                        {c.existingLocationId ? <p className="text-xs">Joins the existing place <span className="font-medium">{placeName.get(c.existingLocationId) ?? "on record"}</span>.</p> : null}
                      </div>
                      <p className="text-sm tabular-nums text-muted-foreground">{c.trips} trip{c.trips === 1 ? "" : "s"}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </>
      ) : null}
    </div>
  );
}
