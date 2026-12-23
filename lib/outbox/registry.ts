import type { Registry } from "./relay";
import { BILLING_NOTICE_EVENT, deliverBillingNotice } from "@/lib/billing/comms";
import { NOTIFICATION_EVENT, deliverNotificationEmails, pushNotificationMessage } from "@/lib/notifications/dispatch";
import { BRIEF_READY_EVENT } from "@/lib/ai/brief/generate";
import { deliverBriefEmail } from "@/lib/ai/brief/deliver";
import { notifyStationDay, STATION_DAY_EVENTS } from "@/lib/station/day-events";
import { projectStationDayEvent } from "@/lib/read-models/kpi";

/**
 * ARCH-005: event type → subscribers. Add a subscriber here; never call side
 * effects inline. Built lazily: producers import the outbox runner, so a
 * module-level object would be created mid-cycle with undefined keys.
 */
let registry: Registry | null = null;
export function outboxRegistry(): Registry {
  registry ??= {
    [BILLING_NOTICE_EVENT]: [{ name: "billing-email", handle: deliverBillingNotice }],
    [BRIEF_READY_EVENT]: [{ name: "brief-email", handle: deliverBriefEmail }],
    // STN-001: DM-002 adds a ledger subscriber to Approved/Reopened.
    ...Object.fromEntries(STATION_DAY_EVENTS.map((t) => [t, [{ name: "station-day-notify", handle: notifyStationDay }, { name: "kpi-project", handle: projectStationDayEvent }]])),
    [NOTIFICATION_EVENT]: [
      { name: "notification-push", handle: pushNotificationMessage },
      { name: "notification-email", handle: deliverNotificationEmails },
    ],
  };
  for (const key of Object.keys(registry)) {
    if (!key || key === "undefined") throw new Error("outbox registry built with an undefined event type (import cycle)");
  }
  return registry;
}
