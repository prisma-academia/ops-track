import { z } from "zod";
import type { TemplateChannel, TemplateVariable } from "./message-template";

/**
 * CON-006: console broadcasts. Pure (no database) so the console form and the
 * server share the audience shape, the channel → template mapping, the quiet
 * hours rule, the variables the sender fills per recipient, and the stats maths.
 */

export const BROADCAST_CHANNELS = ["EMAIL", "WHATSAPP", "IN_APP", "PUSH", "SMS"] as const;
export type BroadcastChannel = (typeof BROADCAST_CHANNELS)[number];
export const BROADCAST_CHANNEL_LABELS: Record<BroadcastChannel, string> = { EMAIL: "E-mail", WHATSAPP: "WhatsApp", IN_APP: "In-app inbox", PUSH: "Push (mobile app)", SMS: "SMS" };

/** Which CON-007 template channel a broadcast channel reads its words from. Push uses the in-app title and body. */
export const TEMPLATE_CHANNEL_FOR: Record<BroadcastChannel, TemplateChannel> = { EMAIL: "EMAIL", WHATSAPP: "WHATSAPP", IN_APP: "IN_APP", PUSH: "IN_APP", SMS: "SMS" };

/** Channels that reach outside the app: these are throttled and held in quiet hours (in-app is silent and immediate). */
export const THROTTLED_CHANNELS: readonly BroadcastChannel[] = ["EMAIL", "WHATSAPP", "PUSH", "SMS"];
/** Channels held during the campaign's quiet hours (e-mail waits in an inbox, so it goes out). */
export const QUIET_HELD_CHANNELS: readonly BroadcastChannel[] = ["WHATSAPP", "PUSH", "SMS"];

/** Quiet hours for broadcasts, Africa/Lagos wall clock (todov1/22 §2.2). */
export const BROADCAST_QUIET_HOURS = { start: "21:00", end: "07:00", timeZone: "Africa/Lagos" } as const;

export const BroadcastAudienceSchema = z.object({
  planCodes: z.array(z.string().min(1)).max(50).optional(),
  subscriptionStatuses: z.array(z.string().min(1)).max(10).optional(),
  modules: z.array(z.enum(["STATION", "FLEET"])).max(2).optional(),
  tenantIds: z.array(z.string().min(1)).max(500).optional(),
  /** Tenant.region, compared case-insensitively. */
  regions: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  ownersOnly: z.boolean().optional(),
  /** CON-006: people in these role segments (see BROADCAST_ROLE_SEGMENTS); owners always count. Empty or absent = everyone. */
  roleSegments: z.array(z.enum(["managers", "approvers", "finance", "fleet_ops", "station_ops"])).max(5).optional(),
});

/**
 * CON-006: segments by what people may do. TenantUser has no role field
 * (role templates are copied into permissions at assignment, AGENTS.md), so a
 * segment is "anyone holding at least one of these permissions". Owners hold
 * every permission, so they are in every segment.
 */
export const BROADCAST_ROLE_SEGMENTS = {
  managers: { label: "Managers (manage users or stations)", permissions: ["tenant.users:write", "tenant.station.users:write", "tenant.stations:write", "tenant.fleet.settings:write"] },
  approvers: { label: "Approvers (approve station days)", permissions: ["tenant.station-day:approve", "tenant.variance-audit:write"] },
  finance: { label: "Finance (payments, bank accounts, ledger)", permissions: ["tenant.bank-accounts:write", "tenant.fleet.payments:write", "tenant.fleet.ledger:write", "tenant.fleet.bank-accounts:write", "tenant.expenses:write"] },
  fleet_ops: { label: "Fleet operations (orders, trips, trucks)", permissions: ["tenant.fleet.orders:write", "tenant.fleet.transports:write", "tenant.fleet.trucks:write", "tenant.fleet.drivers:write"] },
  station_ops: { label: "Station operations (shifts, dippings, prices)", permissions: ["tenant.shifts:write", "tenant.dippings:write", "tenant.station-day:operate", "tenant.prices:write"] },
} as const satisfies Record<string, { label: string; permissions: readonly string[] }>;
export type BroadcastRoleSegment = keyof typeof BROADCAST_ROLE_SEGMENTS;

/** Pure: the permission keys that put a person in any of the chosen segments. */
export function segmentPermissions(segments: readonly BroadcastRoleSegment[] | undefined): string[] {
  return [...new Set((segments ?? []).flatMap((s) => BROADCAST_ROLE_SEGMENTS[s].permissions))];
}
export type BroadcastAudience = z.infer<typeof BroadcastAudienceSchema>;

export function parseBroadcastAudience(raw: unknown): BroadcastAudience {
  const r = BroadcastAudienceSchema.safeParse(raw ?? {});
  // A malformed audience must never become "everyone".
  return r.success ? r.data : { tenantIds: [] };
}

export type TenantSegment = { tenantId: string; modules: string[]; planCode: string | null; subscriptionStatus: string | null; region: string | null };

/** Tenant-level filters (owners-only is applied per user). Every filter given must match; empty = everyone. */
export function tenantMatches(a: BroadcastAudience, t: TenantSegment): boolean {
  if (a.tenantIds && !a.tenantIds.includes(t.tenantId)) return false;
  if (a.modules?.length && !a.modules.some((m) => t.modules.includes(m))) return false;
  if (a.planCodes?.length && (!t.planCode || !a.planCodes.includes(t.planCode))) return false;
  if (a.subscriptionStatuses?.length && (!t.subscriptionStatus || !a.subscriptionStatuses.includes(t.subscriptionStatus))) return false;
  if (a.regions?.length) {
    const region = t.region?.trim().toLowerCase();
    if (!region || !a.regions.some((r) => r.trim().toLowerCase() === region)) return false;
  }
  return true;
}

/** Plain-words summary of an audience for lists and confirmations. */
export function describeAudience(a: BroadcastAudience): string {
  const parts: string[] = [];
  if (a.tenantIds) parts.push(a.tenantIds.length ? `${a.tenantIds.length} chosen workspace${a.tenantIds.length === 1 ? "" : "s"}` : "no workspaces");
  if (a.planCodes?.length) parts.push(`plan ${a.planCodes.join(" or ")}`);
  if (a.subscriptionStatuses?.length) parts.push(`status ${a.subscriptionStatuses.map((s) => s.toLowerCase().replace(/_/g, " ")).join(" or ")}`);
  if (a.modules?.length) parts.push(`using ${a.modules.map((m) => (m === "FLEET" ? "Fleet" : "Station")).join(" or ")}`);
  if (a.regions?.length) parts.push(`in ${a.regions.join(" or ")}`);
  const who = a.ownersOnly
    ? "Owners"
    : a.roleSegments?.length
      ? `Owners and ${a.roleSegments.map((s) => BROADCAST_ROLE_SEGMENTS[s].label.replace(/ \(.*\)$/, "").toLowerCase()).join(" or ")}`
      : "Everyone";
  return parts.length ? `${who} in workspaces with ${parts.join(", ")}` : `${who} in every workspace (archived ones excluded)`;
}

/* ---------------- variables ---------------- */

/** Values the sender fills for each recipient; a template may use any of them without the console supplying a value. */
export const RECIPIENT_VARIABLES: TemplateVariable[] = [
  { name: "firstName", description: "Recipient's first name (falls back to \"there\")", required: false, sample: "Amina" },
  { name: "fullName", description: "Recipient's full name", required: false, sample: "Amina Bello" },
  { name: "tenantName", description: "Workspace (business) name", required: false, sample: "Kano Fuels Ltd" },
  { name: "workspaceUrl", description: "Link to the recipient's workspace", required: false, sample: "https://kano-fuels.opstrack.test" },
];
export const RECIPIENT_VARIABLE_NAMES = new Set(RECIPIENT_VARIABLES.map((v) => v.name));

/** Required template variables the console must give a value for (recipient ones are filled by the sender). */
export function missingCampaignValues(variables: TemplateVariable[], data: Record<string, string>): string[] {
  return variables.filter((v) => v.required && !RECIPIENT_VARIABLE_NAMES.has(v.name) && !(data[v.name] ?? "").trim()).map((v) => v.name);
}

/* ---------------- quiet hours ---------------- */

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

function localMinutes(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  return Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
}

/** Whether `now` is inside the broadcast quiet window (crosses midnight). */
export function inBroadcastQuietHours(now: Date, q: { start: string; end: string; timeZone: string } = BROADCAST_QUIET_HOURS): boolean {
  const at = localMinutes(now, q.timeZone);
  const start = minutes(q.start);
  const end = minutes(q.end);
  if (start === end) return false;
  return start < end ? at >= start && at < end : at >= start || at < end;
}

/* ---------------- stats ---------------- */

export type BroadcastMessageStatus = "PENDING" | "SENDING" | "SENT" | "DELIVERED" | "READ" | "FAILED" | "SKIPPED" | "CANCELLED";
export type ChannelStats = { total: number; waiting: number; sent: number; delivered: number; read: number; failed: number; skipped: number; cancelled: number };
export const emptyStats = (): ChannelStats => ({ total: 0, waiting: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, cancelled: 0 });

/**
 * Funnel counts: "sent" includes delivered and read, "delivered" includes read.
 * `inAppRead` lifts in-app rows to read from the inbox (their readAt lives on
 * the notification delivery, not on the message row).
 */
export function tallyStats(rows: { channel: BroadcastChannel; status: BroadcastMessageStatus; count: number }[], inAppRead = 0) {
  const byChannel = Object.fromEntries(BROADCAST_CHANNELS.map((c) => [c, emptyStats()])) as Record<BroadcastChannel, ChannelStats>;
  for (const r of rows) {
    const s = byChannel[r.channel];
    s.total += r.count;
    if (r.status === "PENDING" || r.status === "SENDING") s.waiting += r.count;
    if (r.status === "SENT" || r.status === "DELIVERED" || r.status === "READ") s.sent += r.count;
    if (r.status === "DELIVERED" || r.status === "READ") s.delivered += r.count;
    if (r.status === "READ") s.read += r.count;
    if (r.status === "FAILED") s.failed += r.count;
    if (r.status === "SKIPPED") s.skipped += r.count;
    if (r.status === "CANCELLED") s.cancelled += r.count;
  }
  // In-app: the inbox row exists the moment it is sent, so sent = delivered.
  const inApp = byChannel.IN_APP;
  inApp.delivered = inApp.sent;
  inApp.read = Math.min(inApp.sent, inAppRead);
  const total = Object.values(byChannel).reduce((acc, s) => {
    for (const k of Object.keys(acc) as (keyof ChannelStats)[]) acc[k] += s[k];
    return acc;
  }, emptyStats());
  return { byChannel, total };
}

/** SENT when nothing failed, PARTIAL when some failed and some went, FAILED when none went. */
export function settledStatus(t: ChannelStats): "SENT" | "PARTIAL" | "FAILED" {
  if (t.failed === 0) return t.sent > 0 || t.skipped === 0 ? "SENT" : "FAILED";
  return t.sent > 0 ? "PARTIAL" : "FAILED";
}

export const CAMPAIGN_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draft",
  SCHEDULED: "Scheduled",
  SENDING: "Sending",
  SENT: "Sent",
  PARTIAL: "Partly delivered",
  FAILED: "Not delivered",
  CANCELLED: "Cancelled",
};

/** Retry delay for a failed e-mail or WhatsApp send: 1, 2, 4, 8 minutes … (attempts counted from 1). */
export const retryDelayMs = (attempt: number) => Math.min(60, 2 ** Math.max(0, attempt - 1)) * 60_000;
export const MAX_BROADCAST_ATTEMPTS = 5;
