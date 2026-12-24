import type { TemplateChannel, TemplateContent, TemplateVariable } from "@/lib/shared/message-template";

/**
 * CON-007: templates that code paths look up by key. Their key, channel and
 * variables are fixed here (the code supplies the values); the console edits
 * only the words. Each starts as an English v1 draft with the built-in text,
 * so nothing changes for customers until someone publishes.
 */
export type SystemTemplate = { key: string; channel: TemplateChannel; name: string; description: string; variables: TemplateVariable[]; starter: TemplateContent };

export const BILLING_TEMPLATE_KINDS = [
  "trial_reminder",
  "trial_expired",
  "renewal_invoice",
  "payment_received",
  "past_due",
  "suspended",
  "cancelled",
  // BIL-013: the rest of the lifecycle (todov1/23 §1).
  "welcome",
  "trial_expired_reminder",
  "renewal_reminder",
  "past_due_reminder",
  "suspended_reminder",
  "cancel_scheduled",
  "win_back",
  "deletion_scheduled",
  "deletion_warning",
  "export_ready",
  // CON-003: owners hear about lifecycle changes made from the console.
  "workspace_suspended",
  "workspace_archived",
  "workspace_restored",
  "workspace_read_only",
  "workspace_read_only_ended",
  // Q6 (BIL-013): an add-on price rise, 30 days before it reaches the workspace.
  "addon_price_change",
] as const;
export type BillingTemplateKind = (typeof BILLING_TEMPLATE_KINDS)[number];

export const billingTemplateKey = (kind: BillingTemplateKind) => `billing.${kind}`;

/** Every billing notice gets the same values; templates use the ones they need. */
export const BILLING_VARIABLES: TemplateVariable[] = [
  { name: "tenantName", description: "Workspace (business) name", required: false, sample: "Kano Fuels Ltd" },
  { name: "billingUrl", description: "Link to the workspace's Billing page", required: true, sample: "https://kano-fuels.opstrack.test/admin/workspace/billing" },
  { name: "planName", description: "Plan name (the add-on's name in an add-on price notice)", required: false, sample: "Growth" },
  { name: "amount", description: "Amount in naira, formatted", required: false, sample: "₦45,000.00" },
  { name: "invoiceNumber", description: "Invoice number (may be empty)", required: false, sample: "OT-2027-0042" },
  { name: "date", description: "The date that matters for this notice", required: false, sample: "Fri Jan 15 2027" },
  { name: "daysLeft", description: "Days left (number)", required: false, sample: "3" },
  { name: "daysLeftText", description: "Days left in words, e.g. \"3 days\" or \"1 day\"", required: false, sample: "3 days" },
  { name: "actionUrl", description: "Link for the one action this notice asks for (e.g. the export download); may be empty", required: false, sample: "https://kano-fuels.opstrack.test/api/tenant/workspace/exports/abc/download" },
];

/** Same words for e-mail and in-app (the subject is e-mail only). */
const both = (name: string, subject: string, title: string, body: string) => ({ name, email: { subject, title, body }, inApp: { title, body } });

const BILLING_TEXT: Record<BillingTemplateKind, { name: string; email: TemplateContent; inApp: TemplateContent }> = {
  trial_reminder: {
    name: "Trial ending soon",
    email: { subject: "Your OpsTrack trial ends in {{daysLeftText}}", title: "{{daysLeftText}} left in your trial", body: "The free trial for {{tenantName}} ends on {{date}}.\nChoose a plan to keep working without interruption: {{billingUrl}}" },
    inApp: { title: "{{daysLeftText}} left in your trial", body: "The free trial for {{tenantName}} ends on {{date}}.\nChoose a plan to keep working without interruption: {{billingUrl}}" },
  },
  trial_expired: {
    name: "Trial ended",
    email: { subject: "Your OpsTrack trial has ended", title: "Trial ended: your data is safe", body: "The trial for {{tenantName}} has ended, so the workspace is read-only.\nChoose a plan to continue where you left off: {{billingUrl}}" },
    inApp: { title: "Trial ended: your data is safe", body: "The trial for {{tenantName}} has ended, so the workspace is read-only.\nChoose a plan to continue where you left off: {{billingUrl}}" },
  },
  renewal_invoice: {
    name: "Renewal invoice",
    email: { subject: "OpsTrack invoice {{invoiceNumber}}: {{amount}} due {{date}}", title: "Renewal invoice {{invoiceNumber}}", body: "Your {{planName}} subscription for {{tenantName}} renews on {{date}}. Amount due: {{amount}}.\nPay by transfer or card, or keep credit on your account to pay automatically: {{billingUrl}}" },
    inApp: { title: "Renewal invoice {{invoiceNumber}}", body: "Your {{planName}} subscription for {{tenantName}} renews on {{date}}. Amount due: {{amount}}.\nPay by transfer or card, or keep credit on your account to pay automatically: {{billingUrl}}" },
  },
  payment_received: {
    name: "Payment received",
    email: { subject: "Payment received: {{amount}}", title: "Thank you, payment received", body: "We received {{amount}} for {{tenantName}}.\nYour receipt is in Billing: {{billingUrl}}" },
    inApp: { title: "Thank you, payment received", body: "We received {{amount}} for {{tenantName}}.\nYour receipt is in Billing: {{billingUrl}}" },
  },
  past_due: {
    name: "Payment overdue",
    email: { subject: "Your OpsTrack renewal is overdue", title: "Payment overdue", body: "The renewal for {{tenantName}} is unpaid. Everything keeps working until {{date}}; after that the workspace becomes read-only.\nPay now: {{billingUrl}}" },
    inApp: { title: "Payment overdue", body: "The renewal for {{tenantName}} is unpaid. Everything keeps working until {{date}}; after that the workspace becomes read-only.\nPay now: {{billingUrl}}" },
  },
  suspended: {
    name: "Workspace suspended",
    email: { subject: "Your OpsTrack workspace is read-only", title: "Workspace suspended for non-payment", body: "{{tenantName}} is now read-only because the renewal is unpaid. Forecourt capture stays open for 48 hours.\nPay the open invoice to restore full access immediately: {{billingUrl}}" },
    inApp: { title: "Workspace suspended for non-payment", body: "{{tenantName}} is now read-only because the renewal is unpaid. Forecourt capture stays open for 48 hours.\nPay the open invoice to restore full access immediately: {{billingUrl}}" },
  },
  cancelled: {
    name: "Subscription ended",
    email: { subject: "Your OpsTrack subscription has ended", title: "Subscription ended", body: "The subscription for {{tenantName}} has ended. You can still export your data or resubscribe at any time: {{billingUrl}}" },
    inApp: { title: "Subscription ended", body: "The subscription for {{tenantName}} has ended. You can still export your data or resubscribe at any time: {{billingUrl}}" },
  },
  welcome: both(
    "Welcome (trial started)",
    "Welcome to OpsTrack",
    "Welcome to OpsTrack",
    "Your workspace {{tenantName}} is ready and your free trial runs until {{date}}.\nStart with the setup checklist: add your stations, tanks, pumps and prices, then invite your team. Plans and billing: {{billingUrl}}",
  ),
  trial_expired_reminder: both(
    "Trial ended: reminder",
    "Your OpsTrack workspace is waiting for you",
    "Your data is still here",
    "The trial for {{tenantName}} ended on {{date}} and the workspace is read-only. Nothing has been deleted.\nChoose a plan to pick up where you left off: {{billingUrl}}",
  ),
  renewal_reminder: both(
    "Renewal reminder",
    "Reminder: OpsTrack invoice {{invoiceNumber}} is due in {{daysLeftText}}",
    "Renewal due in {{daysLeftText}}",
    "Invoice {{invoiceNumber}} for {{tenantName}} ({{amount}}) is due on {{date}}.\nPay by transfer or card, or top up credit to pay automatically: {{billingUrl}}",
  ),
  past_due_reminder: both(
    "Payment overdue: reminder",
    "Reminder: your OpsTrack renewal is still unpaid",
    "Renewal still unpaid",
    "The renewal for {{tenantName}} is still unpaid. Everything keeps working until {{date}}; after that the workspace becomes read-only.\nPay now: {{billingUrl}}",
  ),
  suspended_reminder: both(
    "Workspace suspended: reminder",
    "Your OpsTrack workspace is still read-only",
    "Workspace still read-only",
    "{{tenantName}} is read-only because the renewal is unpaid. Your data is safe.\nPay the open invoice to restore full access immediately: {{billingUrl}}",
  ),
  cancel_scheduled: both(
    "Cancellation confirmed",
    "Your OpsTrack subscription will end on {{date}}",
    "Cancellation confirmed",
    "The subscription for {{tenantName}} ends on {{date}}. Everything keeps working until then.\nChanged your mind? Resume it in Billing: {{billingUrl}}",
  ),
  win_back: both(
    "Win-back after cancellation",
    "Your OpsTrack data is still here",
    "Come back any time",
    "The subscription for {{tenantName}} has ended, but your data is still kept. Resubscribe and everything is where you left it, or export it: {{billingUrl}}",
  ),
  deletion_scheduled: both(
    "Deletion scheduled",
    "Your OpsTrack workspace will be deleted on {{date}}",
    "Workspace deletion scheduled",
    "{{tenantName}} is closed and will be deleted permanently on {{date}}.\nIf this was a mistake, contact OpsTrack support before then. Invoices are kept as the law requires.",
  ),
  deletion_warning: both(
    "Deletion warning",
    "{{tenantName}} will be deleted in {{daysLeftText}}",
    "Deletion in {{daysLeftText}}",
    "{{tenantName}} will be deleted permanently on {{date}}. After that the data cannot be recovered.\nTo keep it, contact OpsTrack support before then.",
  ),
  export_ready: both(
    "Data export ready",
    "Your OpsTrack data export is ready",
    "Data export ready",
    "The export of {{tenantName}} is ready. Download it (the link works until {{date}}): {{actionUrl}}",
  ),
  workspace_suspended: both(
    "Workspace suspended by OpsTrack",
    "Your OpsTrack workspace has been suspended",
    "Workspace suspended",
    "OpsTrack support has suspended {{tenantName}}. Nobody can sign in or use the apps until it is restored. Your data is kept.\nIf you did not expect this, contact OpsTrack support.",
  ),
  workspace_archived: both(
    "Workspace closed by OpsTrack",
    "Your OpsTrack workspace has been closed",
    "Workspace closed",
    "OpsTrack support has closed (archived) {{tenantName}}. Your data is kept and the workspace can be restored.\nIf you did not expect this, contact OpsTrack support.",
  ),
  workspace_restored: both(
    "Workspace restored",
    "Your OpsTrack workspace is open again",
    "Workspace restored",
    "{{tenantName}} has been restored and your team can sign in again. Plans and billing: {{billingUrl}}",
  ),
  workspace_read_only: both(
    "Workspace made read-only by OpsTrack",
    "Your OpsTrack workspace is read-only for now",
    "Workspace is read-only",
    "OpsTrack support has made {{tenantName}} read-only. Your team can still sign in, read and export, but nothing can be changed until it is lifted.\nIf you did not expect this, contact OpsTrack support.",
  ),
  workspace_read_only_ended: both(
    "Read-only lifted",
    "Your OpsTrack workspace can make changes again",
    "Read-only lifted",
    "{{tenantName}} is no longer read-only. Your team can work as normal again.",
  ),
  addon_price_change: both(
    "Add-on price rise notice",
    "The price of {{planName}} goes up on {{date}}",
    "Add-on price change",
    "The price of the {{planName}} add-on goes up to {{amount}} per unit. {{tenantName}} keeps paying the current price until {{date}}; the new price applies from the first bill after that.\nYou can change or remove add-ons in Billing: {{billingUrl}}",
  ),
};

/** BIL-013: the built-in words for a kind (the fallback when no template is published). */
export function billingStarter(kind: BillingTemplateKind) {
  return BILLING_TEXT[kind];
}

export const SYSTEM_TEMPLATES: SystemTemplate[] = BILLING_TEMPLATE_KINDS.flatMap((kind) => {
  const t = BILLING_TEXT[kind];
  const base = { key: billingTemplateKey(kind), name: `Billing: ${t.name}`, variables: BILLING_VARIABLES };
  return [
    { ...base, channel: "EMAIL" as const, description: "E-mailed to workspace owners.", starter: t.email },
    { ...base, channel: "IN_APP" as const, description: "Posted to workspace owners' in-app inbox.", starter: { title: t.inApp.title, body: t.inApp.body } },
  ];
});

export function systemTemplate(key: string, channel: TemplateChannel): SystemTemplate | undefined {
  return SYSTEM_TEMPLATES.find((t) => t.key === key && t.channel === channel);
}
