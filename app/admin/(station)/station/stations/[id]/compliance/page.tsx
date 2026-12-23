import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { addDays, businessDateOf, daysBetween, parseBusinessDate } from "@/lib/shared/time";
import { compliancePack } from "@/lib/station/litre-tests";
import { PackActions } from "@/components/station/litre-tests/pack-actions";

export const metadata = { title: "Compliance pack" };

const L = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`;
const day = (d: Date | string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
const STATUS: Record<string, string> = { OK: "OK", DUE_SOON: "Due soon", OVERDUE: "Overdue", FAILED: "Failed last test", NEVER_TESTED: "Never tested" };

/**
 * STN-011 (US-16.1): a station's compliance pack for an inspection: litre
 * tests and calibrations with each nozzle's status, the tank strapping charts
 * in use, and the approved pump prices in the period. Printable (save as PDF);
 * the test log also downloads as CSV.
 */
export default async function CompliancePackPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
  const { id } = await params;
  const sp = await searchParams;
  const to = parseBusinessDate(sp.to ?? "") ?? businessDateOf(new Date());
  let from = parseBusinessDate(sp.from ?? "") ?? addDays(to, -89);
  if (daysBetween(from, to) < 0 || daysBetween(from, to) > 366) from = addDays(to, -89);
  const pack = await compliancePack(actor.tenantId, id, { from, to });
  const t = pack.litreTests;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 print:max-w-none">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/admin/station/stations/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" aria-hidden />Back to station
        </Link>
        <form className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1 text-xs">From<input type="date" name="from" defaultValue={from} className="rounded-md border border-border bg-background px-2 py-1 text-sm" /></label>
          <label className="flex flex-col gap-1 text-xs">To<input type="date" name="to" defaultValue={to} className="rounded-md border border-border bg-background px-2 py-1 text-sm" /></label>
          <button type="submit" className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">Show</button>
        </form>
        <PackActions csvHref={`/api/tenant/stations/${id}/compliance-pack?from=${from}&to=${to}&format=csv`} />
      </div>

      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Compliance pack · {pack.station.name}</h1>
        <p className="text-sm text-muted-foreground">
          {[pack.station.organization, pack.station.code, pack.station.address].filter(Boolean).join(" · ")}
        </p>
        <p className="text-sm text-muted-foreground">Period {day(from)} – {day(to)} · generated {new Date(pack.generatedAt).toLocaleString("en-NG")} ({pack.timezone})</p>
      </header>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Nozzles</h2>
        <p className="text-sm text-muted-foreground">Tolerance ±{t.tolerancePct}% of the pump reading. {t.summary.nozzles} nozzles: {t.summary.overdue} overdue, {t.summary.failed} failed, {t.summary.neverTested} never tested.</p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="p-2 font-medium">Nozzle</th>
              <th className="p-2 font-medium">Tank</th>
              <th className="p-2 font-medium">Last test</th>
              <th className="p-2 text-right font-medium">Deviation</th>
              <th className="p-2 font-medium">Next due</th>
              <th className="p-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {t.nozzles.map((r) => (
              <tr key={r.nozzleId} className="border-b border-border">
                <td className="p-2">{r.label}</td>
                <td className="p-2">{r.tank} · {r.product}</td>
                <td className="p-2">{r.lastTestedAt ? day(r.lastTestedAt) : "—"}</td>
                <td className="p-2 text-right font-mono">{r.lastDeviationPct == null ? "—" : pct(r.lastDeviationPct)}</td>
                <td className="p-2">{r.nextDueAt ? day(`${r.nextDueAt}T00:00:00Z`) : "—"}</td>
                <td className="p-2">{STATUS[r.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="flex flex-col gap-2 print:break-before-page">
        <h2 className="text-base font-semibold">Litre tests and calibrations in the period</h2>
        {t.tests.length ? (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="p-2 font-medium">Date</th>
                <th className="p-2 font-medium">Nozzle</th>
                <th className="p-2 font-medium">Kind</th>
                <th className="p-2 text-right font-medium">Pump</th>
                <th className="p-2 text-right font-medium">Measure</th>
                <th className="p-2 text-right font-medium">Deviation</th>
                <th className="p-2 font-medium">Result</th>
                <th className="p-2 font-medium">Tested by / certificate</th>
              </tr>
            </thead>
            <tbody>
              {t.tests.map((x) => (
                <tr key={x.id} className="border-b border-border">
                  <td className="p-2 whitespace-nowrap">{day(x.testedAt)}</td>
                  <td className="p-2">{x.nozzle}</td>
                  <td className="p-2">{x.kind === "CALIBRATION" ? "Calibration" : "Litre test"}</td>
                  <td className="p-2 text-right font-mono">{L(x.pumpLitres)}</td>
                  <td className="p-2 text-right font-mono">{L(x.measuredLitres)}</td>
                  <td className="p-2 text-right font-mono">{pct(x.deviationPct)}</td>
                  <td className="p-2">{x.withinTolerance ? "Pass" : "Fail"}</td>
                  <td className="p-2">{[x.testedBy ?? x.recordedBy, x.certificateNumber ? `Cert. ${x.certificateNumber}` : null].filter(Boolean).join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">No tests recorded in this period.</p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Tanks and strapping charts</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="p-2 font-medium">Tank</th>
              <th className="p-2 text-right font-medium">Capacity</th>
              <th className="p-2 font-medium">Strapping chart in use</th>
            </tr>
          </thead>
          <tbody>
            {pack.tanks.map((k) => (
              <tr key={k.name} className="border-b border-border">
                <td className="p-2">{k.name} · {k.product}{k.status !== "ACTIVE" ? ` (${k.status.toLowerCase()})` : ""}</td>
                <td className="p-2 text-right font-mono">{L(k.capacity)}</td>
                <td className="p-2">{k.strapping ? `Version ${k.strapping.version}${k.strapping.source ? ` · ${k.strapping.source}` : ""} · up to ${k.strapping.maxCm} cm / ${L(k.strapping.maxLiters)} · uploaded ${day(k.strapping.uploadedAt)}` : "None uploaded"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Pump prices in the period</h2>
        {pack.prices.length ? (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="p-2 font-medium">From</th>
                <th className="p-2 font-medium">Product</th>
                <th className="p-2 text-right font-medium">Price per litre</th>
                <th className="p-2 text-right font-medium">Before</th>
              </tr>
            </thead>
            <tbody>
              {pack.prices.map((p, i) => (
                <tr key={i} className="border-b border-border">
                  <td className="p-2 whitespace-nowrap">{new Date(p.effectiveFrom).toLocaleString("en-NG")}</td>
                  <td className="p-2">{p.product}</td>
                  <td className="p-2 text-right font-mono">₦{p.price.toLocaleString("en-NG", { minimumFractionDigits: 2 })}</td>
                  <td className="p-2 text-right font-mono">{p.previous == null ? "—" : `₦${p.previous.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-muted-foreground">No approved price changes in this period.</p>
        )}
      </section>

      <p className="text-xs text-muted-foreground">Licences and permits are not part of this pack yet. Check the formats against the current NMDPRA requirements before relying on it for an inspection.</p>
    </div>
  );
}
