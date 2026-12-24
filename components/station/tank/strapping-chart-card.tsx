"use client";

import { useEffect, useState } from "react";
import { FileUp, Ruler } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * STN-002 (US-3.10): the tank's strapping chart. Upload a CSV (cm, litres per
 * row) as a new version, and work out what a dip in cm gives before it is
 * recorded (gross, water, net for the book, litres at 15 °C).
 */

type Chart = { id: string; version: number; maxCm: string | number; maxLiters: string | number; sourceName: string | null; createdAt: string; rows: number };
type Volumes = { chartVersion: number; grossLiters: number; waterLiters: number; netLiters: number; liters15: number; vcf: number };

const litres = (n: number | string) => `${Number(n).toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`;
const MAX_FILE = 500_000;

export function StrappingChartCard({ stationId, tankId, canUpload, canPreview }: { stationId: string; tankId: string; canUpload: boolean; canPreview: boolean }) {
  const base = `/api/tenant/stations/${stationId}/tanks/${tankId}/strapping`;
  const [chart, setChart] = useState<Chart | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [csv, setCsv] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dip, setDip] = useState({ dipCm: "", waterCm: "", temperatureC: "" });
  const [volumes, setVolumes] = useState<Volumes | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<{ chart: Chart | null }>(base).then((res) => {
      if (!live) return;
      if (res.error) setLoadError(res.error.message);
      else setChart(res.data?.chart ?? null);
    });
    return () => {
      live = false;
    };
  }, [base]);

  async function pickFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_FILE) {
      setUploadMsg({ ok: false, text: "That file is too large for a strapping chart (500 KB at most)." });
      return;
    }
    setCsv(await file.text());
    if (!sourceName) setSourceName(file.name);
    setUploadMsg(null);
  }

  async function upload() {
    setUploading(true);
    setUploadMsg(null);
    const res = await apiPost<{ chart: Omit<Chart, "rows"> }>(base, { csv, sourceName: sourceName.trim() || undefined });
    setUploading(false);
    if (res.error) return setUploadMsg({ ok: false, text: res.error.message });
    const fresh = await apiGet<{ chart: Chart | null }>(base);
    setChart(fresh.data?.chart ?? null);
    setCsv("");
    setSourceName("");
    setVolumes(null);
    setUploadMsg({ ok: true, text: `Version ${res.data?.chart.version} saved. New cm dips use it from now on.` });
  }

  async function preview(e: React.FormEvent) {
    e.preventDefault();
    setPreviewError(null);
    setVolumes(null);
    const q = new URLSearchParams({ dipCm: dip.dipCm });
    if (dip.waterCm) q.set("waterCm", dip.waterCm);
    if (dip.temperatureC) q.set("temperatureC", dip.temperatureC);
    const res = await apiGet<Volumes>(`${base}/compute?${q}`);
    if (res.error) setPreviewError(res.error.message);
    else setVolumes(res.data);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ruler className="size-4 text-muted-foreground" aria-hidden />
          Strapping chart
        </CardTitle>
        <CardDescription>Dips entered in centimetres are turned into litres with this chart. Water is taken off; the book holds net litres at the tank&apos;s temperature, and litres at 15 °C are kept on each dip.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {loadError ? <p className="text-sm text-red-600 dark:text-red-400" role="alert">{loadError}</p> : null}
        {chart === undefined && !loadError ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {chart === null ? <p className="text-sm text-muted-foreground">No chart yet. Until one is uploaded, dips on this tank are entered in litres.</p> : null}
        {chart ? (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Version", String(chart.version)],
              ["Rows", chart.rows.toLocaleString("en-NG")],
              ["Top of chart", `${Number(chart.maxCm).toLocaleString("en-NG")} cm · ${litres(chart.maxLiters)}`],
              ["Uploaded", new Date(chart.createdAt).toLocaleDateString("en-NG", { dateStyle: "medium" })],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md border border-border p-3">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-sm font-semibold">{v}</dd>
              </div>
            ))}
            {chart.sourceName ? <p className="col-span-full text-xs text-muted-foreground">Source: {chart.sourceName}</p> : null}
          </dl>
        ) : null}

        {chart && canPreview ? (
          <form onSubmit={preview} className="flex flex-col gap-3" aria-label="Work out a dip">
            <h3 className="text-sm font-medium">Work out a dip</h3>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="dip-cm" className="text-xs">Product dip (cm)</Label>
                <Input id="dip-cm" type="number" min={0} step="0.1" inputMode="decimal" required className="w-32" value={dip.dipCm} onChange={(e) => setDip({ ...dip, dipCm: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="water-cm" className="text-xs">Water dip (cm, optional)</Label>
                <Input id="water-cm" type="number" min={0} step="0.1" inputMode="decimal" className="w-32" value={dip.waterCm} onChange={(e) => setDip({ ...dip, waterCm: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="temp-c" className="text-xs">Temperature (°C, optional)</Label>
                <Input id="temp-c" type="number" min={-10} max={60} step="0.1" inputMode="decimal" className="w-32" value={dip.temperatureC} onChange={(e) => setDip({ ...dip, temperatureC: e.target.value })} />
              </div>
              <Button type="submit" variant="outline" size="sm">Work out</Button>
            </div>
            {previewError ? <p className="text-sm text-red-600 dark:text-red-400" role="alert">{previewError}</p> : null}
            {volumes ? (
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-live="polite">
                {[
                  ["Gross", litres(volumes.grossLiters)],
                  ["Water", litres(volumes.waterLiters)],
                  ["Net (book)", litres(volumes.netLiters)],
                  ["At 15 °C", `${litres(volumes.liters15)} (×${volumes.vcf})`],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-md border border-border p-3">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="font-mono text-sm font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </form>
        ) : null}

        {canUpload ? (
          <section className="flex flex-col gap-3" aria-label="Upload a chart">
            <h3 className="text-sm font-medium">{chart ? "Upload a new version" : "Upload a chart"}</h3>
            <p className="text-xs text-muted-foreground">A CSV with centimetres and litres per row (comma, semicolon or tab; a header row is fine). Both columns must climb. Earlier dips keep the version they were worked out with.</p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="chart-file" className="text-xs">CSV file</Label>
                <Input id="chart-file" type="file" accept=".csv,text/csv,text/plain" className="w-64" onChange={(e) => void pickFile(e.target.files?.[0])} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="chart-source" className="text-xs">Source (optional)</Label>
                <Input id="chart-source" maxLength={200} placeholder="Calibration certificate no." className="w-64" value={sourceName} onChange={(e) => setSourceName(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="chart-csv" className="text-xs">Or paste the rows</Label>
              <Textarea id="chart-csv" rows={5} className="font-mono text-xs" placeholder={"cm,litres\n0,0\n10,412.5\n20,1180"} value={csv} onChange={(e) => setCsv(e.target.value)} />
            </div>
            <div className="flex items-center gap-3">
              <Button type="button" size="sm" disabled={uploading || csv.trim().length < 3} onClick={() => void upload()} className="gap-1.5">
                <FileUp className="size-4" aria-hidden />
                {uploading ? "Saving…" : "Save chart"}
              </Button>
              {uploadMsg ? <p className={`text-sm ${uploadMsg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`} role={uploadMsg.ok ? "status" : "alert"}>{uploadMsg.text}</p> : null}
            </div>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
