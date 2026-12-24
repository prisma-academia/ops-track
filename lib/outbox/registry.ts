import type { Registry } from "./relay";
import { BILLING_NOTICE_EVENT, deliverBillingNotice } from "@/lib/billing/comms";
import { NOTIFICATION_EVENT, deliverNotificationEmails, pushNotificationMessage } from "@/lib/notifications/dispatch";
import { deliverNotificationPhones } from "@/lib/notifications/phone-channels";
import { EXPENSE_SUBMITTED_EVENT, sendExpenseApprovalLinks } from "@/lib/notifications/action-links";
import { BRIEF_READY_EVENT } from "@/lib/ai/brief/generate";
import { deliverBriefEmail } from "@/lib/ai/brief/deliver";
import { notifyStationDay, STATION_DAY_EVENTS } from "@/lib/station/day-events";
import { projectStationDayEvent } from "@/lib/read-models/kpi";
import { ledgerStationDayEvent } from "@/lib/ledger/station-day";
import { ledgerClientFillEvent } from "@/lib/ledger/client-fills";
import { FILL_DISPENSED_EVENT, FILL_VOIDED_EVENT, deliverFillReceipt, deliverFillVoided } from "@/lib/commercial/fill-receipt";
import { deliverLowBalanceCheck } from "@/lib/commercial/low-balance";
import { OUTBOX_TO_PUBLIC } from "@/lib/webhooks/catalogue";
import { fanoutWebhooks } from "@/lib/webhooks/fanout";
import { HANDOVER_DECIDED_EVENT, HANDOVER_REQUESTED_EVENT, notifyHandover } from "@/lib/station/handover-events";
import { publishStationDayLive } from "@/lib/notifications/live-updates";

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
    ...Object.fromEntries(STATION_DAY_EVENTS.map((t) => [t, [
      { name: "station-day-notify", handle: notifyStationDay },
      { name: "kpi-project", handle: projectStationDayEvent },
      // DM-003: approved days post to the ledger; reopened ones are reversed.
      ...(t === "StationDayApproved" || t === "StationDayReopened" ? [{ name: "ledger-station-day", handle: ledgerStationDayEvent }] : []),
      // NOT-006 follow-up: live update hint for open screens.
      { name: "live-station-day", handle: publishStationDayLive },
    ]])),
    [NOTIFICATION_EVENT]: [
      { name: "notification-push", handle: pushNotificationMessage },
      { name: "notification-email", handle: deliverNotificationEmails },
      // NOT-004: SMS and WhatsApp deliveries.
      { name: "notification-phone", handle: deliverNotificationPhones },
    ],
    // NOT-005: approval links to the people who can approve a new expense.
    [EXPENSE_SUBMITTED_EVENT]: [{ name: "expense-approval-links", handle: sendExpenseApprovalLinks }],
    // STN-009: shift handover notices to the incoming and outgoing supervisors.
    [HANDOVER_REQUESTED_EVENT]: [{ name: "shift-handover-notify", handle: notifyHandover }],
    [HANDOVER_DECIDED_EVENT]: [{ name: "shift-handover-notify", handle: notifyHandover }],
    [FILL_DISPENSED_EVENT]: [
      { name: "client-fill-receipt", handle: deliverFillReceipt },
      // COM-004: one low-balance alert when a prepaid balance drops below the client's amount.
      { name: "client-low-balance", handle: deliverLowBalanceCheck },
      // DM-003: the fill moves the station's client-account tender onto the client in the ledger.
      { name: "ledger-client-fill", handle: ledgerClientFillEvent },
    ],
    [FILL_VOIDED_EVENT]: [
      { name: "client-fill-voided", handle: deliverFillVoided },
      { name: "client-low-balance", handle: deliverLowBalanceCheck },
      // DM-003: a voided fill has its ledger posting reversed.
      { name: "ledger-client-fill", handle: ledgerClientFillEvent },
    ],
  };
  // ARCH-014: every event with a public type also fans out to webhook endpoints.
  // Idempotent: the registry object is kept, so this must not add a second copy on later calls.
  for (const type of Object.keys(OUTBOX_TO_PUBLIC)) {
    const subs = registry[type] ?? [];
    if (!subs.some((s) => s.name === "webhooks-out")) registry[type] = [...subs, { name: "webhooks-out", handle: fanoutWebhooks }];
  }
  for (const key of Object.keys(registry)) {
    if (!key || key === "undefined") throw new Error("outbox registry built with an undefined event type (import cycle)");
  }
  return registry;
}
