/**
 * ARCH-014: the public webhook event catalogue (`08` §6). Pure.
 *
 * Internal outbox event types never leave the platform as they are: each one
 * that partners may receive maps to a stable, dotted public type here. Adding
 * an event: add it to PUBLIC_EVENTS with its scope, map the outbox type in
 * OUTBOX_TO_PUBLIC, and give it a payload builder in `fanout.ts`.
 *
 * Scope "tenant" events go to the workspace's own endpoints; scope "platform"
 * events go to console endpoints (tenantId null). `webhook.test` is the ping
 * an owner or console user sends by hand, to either kind.
 */
export type WebhookScope = "tenant" | "platform";

export const WEBHOOK_API_VERSION = "2026-12-28";

export const PUBLIC_EVENTS = [
  { type: "station_day.opened", scope: "tenant", label: "A station day was opened" },
  { type: "station_day.submitted", scope: "tenant", label: "A station day was submitted for review" },
  { type: "station_day.approved", scope: "tenant", label: "A station day was approved" },
  { type: "station_day.returned", scope: "tenant", label: "A station day was returned to the station" },
  { type: "station_day.reopened", scope: "tenant", label: "An approved station day was reopened" },
  { type: "station_day.locked", scope: "tenant", label: "A station day was locked" },
  { type: "client_fill.dispensed", scope: "tenant", label: "Fuel was dispensed to a client vehicle" },
  { type: "client_fill.voided", scope: "tenant", label: "A dispensed client fill was voided" },
  { type: "expense.submitted", scope: "tenant", label: "A station expense was submitted" },
  { type: "billing.notice", scope: "platform", label: "A workspace billing notice (invoice, reminder, status change)" },
] as const satisfies ReadonlyArray<{ type: string; scope: WebhookScope; label: string }>;

export type PublicEventType = (typeof PUBLIC_EVENTS)[number]["type"] | "webhook.test";

export const TEST_EVENT = "webhook.test" as const;
export const ALL_EVENTS = "*";

/** Outbox type → public type. Outbox types missing here are never sent out. */
export const OUTBOX_TO_PUBLIC: Readonly<Record<string, Exclude<PublicEventType, "webhook.test">>> = {
  StationDayOpened: "station_day.opened",
  StationDaySubmitted: "station_day.submitted",
  StationDayApproved: "station_day.approved",
  StationDayReturned: "station_day.returned",
  StationDayReopened: "station_day.reopened",
  StationDayLocked: "station_day.locked",
  ClientFillDispensed: "client_fill.dispensed",
  ClientFillVoided: "client_fill.voided",
  ExpenseSubmitted: "expense.submitted",
  "billing.notice": "billing.notice",
};

export function eventsForScope(scope: WebhookScope) {
  return PUBLIC_EVENTS.filter((e) => e.scope === scope);
}

export function scopeOf(type: string): WebhookScope | null {
  return PUBLIC_EVENTS.find((e) => e.type === type)?.scope ?? null;
}

/** Keep known types of this scope (or "*"), drop duplicates; null when something is not allowed. */
export function normaliseSubscription(events: readonly string[], scope: WebhookScope): string[] | null {
  const out = new Set<string>();
  for (const raw of events) {
    const e = raw.trim();
    if (e === ALL_EVENTS) {
      out.add(ALL_EVENTS);
      continue;
    }
    if (scopeOf(e) !== scope) return null;
    out.add(e);
  }
  if (out.has(ALL_EVENTS)) return [ALL_EVENTS];
  return [...out].sort();
}

/** Does an endpoint subscribed to `events` want `type`? The test ping always goes. */
export function wants(events: readonly string[], type: string): boolean {
  return type === TEST_EVENT || events.includes(ALL_EVENTS) || events.includes(type);
}
