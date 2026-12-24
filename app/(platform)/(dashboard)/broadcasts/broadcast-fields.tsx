"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { BROADCAST_CHANNELS, BROADCAST_CHANNEL_LABELS, BROADCAST_ROLE_SEGMENTS, RECIPIENT_VARIABLES, type BroadcastAudience, type BroadcastChannel, type BroadcastRoleSegment } from "@/lib/shared/broadcast";

const STATUSES = ["TRIALING", "TRIAL_EXPIRED", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"];

export type FieldsState = {
  channels: BroadcastChannel[];
  planCodes: string[];
  statuses: string[];
  modules: string[];
  regions: string;
  tenantIds: string;
  ownersOnly: boolean;
  roleSegments: BroadcastRoleSegment[];
  values: string;
  ratePerMinute: number;
  respectQuietHours: boolean;
};

export const emptyFields = (channels: BroadcastChannel[] = []): FieldsState => ({
  channels,
  planCodes: [],
  statuses: [],
  modules: [],
  regions: "",
  tenantIds: "",
  ownersOnly: false,
  roleSegments: [],
  values: "",
  ratePerMinute: 60,
  respectQuietHours: true,
});

const splitList = (s: string) => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

/** Saved campaign → form state. */
export function fromCampaign(c: { channels: string[]; audience: BroadcastAudience; data: Record<string, string>; ratePerMinute: number; respectQuietHours: boolean }): FieldsState {
  return {
    channels: c.channels as BroadcastChannel[],
    planCodes: c.audience.planCodes ?? [],
    statuses: c.audience.subscriptionStatuses ?? [],
    modules: c.audience.modules ?? [],
    regions: (c.audience.regions ?? []).join(", "),
    tenantIds: (c.audience.tenantIds ?? []).join(", "),
    ownersOnly: !!c.audience.ownersOnly,
    roleSegments: c.audience.roleSegments ?? [],
    values: Object.entries(c.data).map(([k, v]) => `${k} = ${v}`).join("\n"),
    ratePerMinute: c.ratePerMinute,
    respectQuietHours: c.respectQuietHours,
  };
}

/** Form state → the API body (minus name and template key). */
export function toPayload(f: FieldsState) {
  const tenantIds = splitList(f.tenantIds);
  const regions = splitList(f.regions);
  const data = Object.fromEntries(
    f.values
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
  );
  return {
    channels: f.channels,
    audience: {
      ...(f.planCodes.length ? { planCodes: f.planCodes } : {}),
      ...(f.statuses.length ? { subscriptionStatuses: f.statuses } : {}),
      ...(f.modules.length ? { modules: f.modules } : {}),
      ...(regions.length ? { regions } : {}),
      ...(tenantIds.length ? { tenantIds } : {}),
      ...(f.ownersOnly ? { ownersOnly: true } : {}),
      ...(!f.ownersOnly && f.roleSegments.length ? { roleSegments: f.roleSegments } : {}),
    },
    data,
    ratePerMinute: f.ratePerMinute,
    respectQuietHours: f.respectQuietHours,
  };
}

/** Channels, audience, fixed values and pacing; shared by the new-broadcast form and the draft editor. */
export function BroadcastFields({ value: f, onChange, plans, available }: { value: FieldsState; onChange: (f: FieldsState) => void; plans: { code: string; name: string }[]; available: BroadcastChannel[] }) {
  const set = (patch: Partial<FieldsState>) => onChange({ ...f, ...patch });
  const toggle = (key: "channels" | "planCodes" | "statuses" | "modules", v: string, on: boolean) => set({ [key]: on ? [...(f[key] as string[]), v] : (f[key] as string[]).filter((x) => x !== v) } as Partial<FieldsState>);
  return (
    <>
      <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Channels</legend>
        <div className="flex flex-wrap gap-4">
          {BROADCAST_CHANNELS.map((c) => {
            const can = available.includes(c);
            return (
              <label key={c} className={`flex items-center gap-2 text-sm ${can ? "" : "text-muted-foreground"}`}>
                <Checkbox checked={f.channels.includes(c)} disabled={!can} onCheckedChange={(v) => toggle("channels", c, !!v)} />
                {BROADCAST_CHANNEL_LABELS[c]}
                {!can && <span className="text-xs">(no template)</span>}
              </label>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">Push uses the in-app template&apos;s title and text. People who turned off announcement e-mails, pushes, WhatsApp or SMS are skipped and counted as skipped.</p>
      </fieldset>

      <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Audience (leave empty for everyone)</legend>
        {plans.length > 0 && (
          <>
            <p className="text-xs text-muted-foreground">Plans</p>
            <div className="flex flex-wrap gap-3">
              {plans.map((p) => (
                <label key={p.code} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={f.planCodes.includes(p.code)} onCheckedChange={(v) => toggle("planCodes", p.code, !!v)} />
                  {p.name}
                </label>
              ))}
            </div>
          </>
        )}
        <p className="text-xs text-muted-foreground">Subscription status</p>
        <div className="flex flex-wrap gap-3">
          {STATUSES.map((s) => (
            <label key={s} className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.statuses.includes(s)} onCheckedChange={(v) => toggle("statuses", s, !!v)} />
              {s.toLowerCase().replaceAll("_", " ")}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Modules</p>
        <div className="flex gap-3">
          {["STATION", "FLEET"].map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.modules.includes(m)} onCheckedChange={(v) => toggle("modules", m, !!v)} />
              {m === "STATION" ? "Stations" : "Fleet"}
            </label>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="bc-regions" className="text-xs text-muted-foreground">Regions / states (comma separated)</Label>
            <Input id="bc-regions" value={f.regions} onChange={(e) => set({ regions: e.target.value })} placeholder="Kano, Lagos" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="bc-tenants" className="text-xs text-muted-foreground">Specific workspace IDs (comma separated)</Label>
            <Input id="bc-tenants" value={f.tenantIds} onChange={(e) => set({ tenantIds: e.target.value })} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={f.ownersOnly} onCheckedChange={(v) => set({ ownersOnly: !!v })} />
          Workspace owners only
        </label>
        {!f.ownersOnly && (
          <>
            <p className="text-xs text-muted-foreground">People who can… (owners are always included; leave empty for everyone)</p>
            <div className="flex flex-wrap gap-3">
              {(Object.keys(BROADCAST_ROLE_SEGMENTS) as BroadcastRoleSegment[]).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={f.roleSegments.includes(k)} onCheckedChange={(v) => set({ roleSegments: v ? [...f.roleSegments, k] : f.roleSegments.filter((x) => x !== k) })} />
                  {BROADCAST_ROLE_SEGMENTS[k].label}
                </label>
              ))}
            </div>
          </>
        )}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="bc-values">Values for the template, one per line: name = value</Label>
        <Textarea id="bc-values" rows={3} value={f.values} onChange={(e) => set({ values: e.target.value })} placeholder={"effectiveDate = 1 February\nlink = https://opstrack.test/whats-new"} />
        <p className="text-xs text-muted-foreground">
          Filled in for each person automatically (declare them on the template to use them): {RECIPIENT_VARIABLES.map((v) => `{{${v.name}}}`).join(", ")}.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-6">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bc-rate">Messages per minute</Label>
          <Input id="bc-rate" type="number" min={1} max={600} className="w-32" value={f.ratePerMinute} onChange={(e) => set({ ratePerMinute: Math.max(1, Math.min(600, Number(e.target.value) || 1)) })} />
        </div>
        <div className="flex items-center gap-2 pb-2">
          <Switch id="bc-quiet" checked={f.respectQuietHours} onCheckedChange={(v) => set({ respectQuietHours: v })} />
          <Label htmlFor="bc-quiet">Hold WhatsApp and push from 21:00 to 07:00 (Lagos)</Label>
        </div>
      </div>
    </>
  );
}
