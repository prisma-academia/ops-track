"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Fuel, Sparkles, Truck } from "lucide-react";
import { apiGet } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { FieldGroup } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/**
 * SS-002 (`23` §3.1 step 3): modules, business type and size, then a
 * suggested plan. The trial includes everything; the choice is remembered so
 * the billing page can open on it when the trial ends.
 */
export type WorkspaceValues = {
  modules: Array<"STATION" | "FLEET">;
  businessType: (typeof BUSINESS_TYPES)[number]["value"];
  stationCount: number;
  truckCount: number;
  planCode?: string;
};

const BUSINESS_TYPES = [
  { value: "station_operator", label: "Filling station operator", modules: ["STATION"] },
  { value: "haulage", label: "Haulage / tanker fleet", modules: ["FLEET"] },
  { value: "station_and_haulage", label: "Stations and our own trucks", modules: ["STATION", "FLEET"] },
  { value: "distributor", label: "Distributor / marketer", modules: ["STATION", "FLEET"] },
  { value: "other", label: "Something else", modules: ["STATION"] },
] as const;

const MODULES = [
  { key: "STATION" as const, title: "Stations", body: "Pumps, tanks, dips, sales, cash and daily reports.", icon: Fuel },
  { key: "FLEET" as const, title: "Fleet", body: "Trucks, trips, waybills, deliveries and receivables.", icon: Truck },
];

type Plan = { code: string; name: string; description: string | null; interval: string; priceKobo: string | null };
type PlansResponse = { billing: boolean; trialDays: number | null; plans: Plan[]; suggested: { code: string; reason: string } | null };

const naira = (kobo: string | null) => (kobo === null ? "" : `₦${(Number(kobo) / 100).toLocaleString("en-NG")}`);
const per = (interval: string) => (interval === "YEAR" ? "year" : interval === "QUARTER" ? "quarter" : "month");

export function WorkspaceForm({
  initial,
  onBack,
  onSubmit,
  pending,
}: {
  initial: WorkspaceValues | null;
  onBack: () => void;
  onSubmit: (v: WorkspaceValues) => void | Promise<void>;
  pending: boolean;
}) {
  const [modules, setModules] = useState<Array<"STATION" | "FLEET">>(initial?.modules ?? ["STATION"]);
  const [businessType, setBusinessType] = useState<WorkspaceValues["businessType"]>(initial?.businessType ?? "station_operator");
  const [stationCount, setStationCount] = useState(String(initial?.stationCount ?? 1));
  const [truckCount, setTruckCount] = useState(String(initial?.truckCount ?? 0));
  const [planCode, setPlanCode] = useState<string | undefined>(initial?.planCode);
  const [plans, setPlans] = useState<PlansResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const planTouched = useRef(!!initial?.planCode);
  const seq = useRef(0);

  const stations = Math.max(0, Math.floor(Number(stationCount) || 0));
  const trucks = Math.max(0, Math.floor(Number(truckCount) || 0));

  // Ask for the suggestion whenever the answers change (debounced).
  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const res = await apiGet<PlansResponse>(`/api/auth/register/plans?modules=${modules.join(",")}&stations=${stations}&trucks=${trucks}`);
      if (mine !== seq.current || !res.data) return;
      setPlans(res.data);
      if (!planTouched.current) setPlanCode(res.data.suggested?.code);
    }, 300);
    return () => clearTimeout(t);
  }, [modules, stations, trucks]);

  function pickBusinessType(v: WorkspaceValues["businessType"]) {
    setBusinessType(v);
    const bt = BUSINESS_TYPES.find((b) => b.value === v);
    if (bt) setModules([...bt.modules]);
  }

  function toggleModule(m: "STATION" | "FLEET") {
    setModules((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!modules.length) {
      setError("Pick at least one module.");
      return;
    }
    setError(null);
    await onSubmit({
      modules,
      businessType,
      stationCount: modules.includes("STATION") ? stations : 0,
      truckCount: modules.includes("FLEET") ? trucks : 0,
      planCode,
    });
  }

  return (
    <form onSubmit={submit}>
      <FieldGroup className="gap-5">
        <FormField label="What kind of business is this?" htmlFor="businessType" required>
          <select
            id="businessType"
            value={businessType}
            onChange={(e) => pickBusinessType(e.target.value as WorkspaceValues["businessType"])}
            className="h-10 w-full rounded-lg border bg-background px-3 text-sm shadow-xs"
          >
            {BUSINESS_TYPES.map((b) => (
              <option key={b.value} value={b.value}>{b.label}</option>
            ))}
          </select>
        </FormField>

        <fieldset>
          <legend className="mb-2 text-sm font-medium">Modules</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {MODULES.map(({ key, title, body, icon: Icon }) => {
              const on = modules.includes(key);
              return (
                <label
                  key={key}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                    on ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                  )}
                >
                  <input type="checkbox" className="mt-1 size-4 accent-current" checked={on} onChange={() => toggleModule(key)} />
                  <span>
                    <span className="flex items-center gap-1.5 text-sm font-semibold"><Icon className="size-4 text-primary" aria-hidden />{title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{body}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null}
        </fieldset>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {modules.includes("STATION") ? (
            <FormField label="How many stations?" htmlFor="stationCount">
              <Input id="stationCount" type="number" inputMode="numeric" min={1} max={10000} value={stationCount} onChange={(e) => setStationCount(e.target.value)} className="h-10" />
            </FormField>
          ) : null}
          {modules.includes("FLEET") ? (
            <FormField label="How many trucks?" htmlFor="truckCount">
              <Input id="truckCount" type="number" inputMode="numeric" min={1} max={100000} value={truckCount} onChange={(e) => setTruckCount(e.target.value)} className="h-10" />
            </FormField>
          ) : null}
        </div>

        {plans?.billing && plans.plans.length ? (
          <fieldset aria-describedby="plan-hint">
            <legend className="mb-1 text-sm font-medium">Suggested plan</legend>
            <p id="plan-hint" className="mb-3 text-xs text-muted-foreground">
              {plans.trialDays ? `Your ${plans.trialDays}-day free trial includes every module; no card needed. ` : ""}
              {plans.suggested ? plans.suggested.reason : "None of our plans covers this size; we'll get in touch with a quote."} You choose and pay only when the trial ends.
            </p>
            <div className="grid gap-2">
              {plans.plans.map((p) => {
                const selected = planCode === p.code;
                const suggested = plans.suggested?.code === p.code;
                return (
                  <label
                    key={p.code}
                    className={cn("flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3 transition-colors", selected ? "border-primary bg-primary/5" : "hover:bg-muted/50")}
                  >
                    <span className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="planCode"
                        className="mt-1 size-4"
                        checked={selected}
                        onChange={() => {
                          planTouched.current = true;
                          setPlanCode(p.code);
                        }}
                      />
                      <span>
                        <span className="flex items-center gap-2 text-sm font-semibold">
                          {p.name}
                          {suggested ? <Badge variant="outline" className="gap-1 border-primary/40 text-primary"><Sparkles className="size-3" aria-hidden />Suggested</Badge> : null}
                        </span>
                        {p.description ? <span className="mt-0.5 block text-xs text-muted-foreground">{p.description}</span> : null}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
                      {naira(p.priceKobo)}
                      <span className="block text-xs font-normal text-muted-foreground">per {per(p.interval)} + VAT</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}

        <div className="mt-2 flex items-center justify-between border-t pt-4">
          <Button type="button" variant="outline" onClick={onBack} disabled={pending} className="h-10 cursor-pointer gap-2 px-5">
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
          <Button type="submit" disabled={pending || !modules.length} className="h-10 cursor-pointer gap-2 px-6">
            {pending ? "Sending code…" : "Start free trial"}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
