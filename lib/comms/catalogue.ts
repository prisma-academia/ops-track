import type { TemplateChannel, TemplateContent, TemplateVariable } from "@/lib/shared/message-template";

/**
 * CON-007: templates that code paths look up by key. Their key, channel and
 * variables are fixed here (the code supplies the values); the console edits
 * only the words. Each starts as an English v1 draft with the built-in text,
 * so nothing changes for customers until someone publishes.
 */
export type SystemTemplate = { key: string; channel: TemplateChannel; name: string; description: string; variables: TemplateVariable[]; starter: TemplateContent };

export const BILLING_TEMPLATE_KINDS = ["trial_reminder", "trial_expired", "renewal_invoice", "payment_received", "past_due", "suspended", "cancelled"] as const;
export type BillingTemplateKind = (typeof BILLING_TEMPLATE_KINDS)[number];

export const billingTemplateKey = (kind: BillingTemplateKind) => `billing.${kind}`;

/** Every billing notice gets the same values; templates use the ones they need. */
export const BILLING_VARIABLES: TemplateVariable[] = [
  { name: "tenantName", description: "Workspace (business) name", required: false, sample: "Kano Fuels Ltd" },
  { name: "billingUrl", description: "Link to the workspace's Billing page", required: true, sample: "https://kano-fuels.opstrack.test/admin/billing" },
  { name: "planName", description: "Plan name", required: false, sample: "Growth" },
  { name: "amount", description: "Amount in naira, formatted", required: false, sample: "₦45,000.00" },
  { name: "invoiceNumber", description: "Invoice number (may be empty)", required: false, sample: "OT-2027-0042" },
  { name: "date", description: "The date that matters for this notice", required: false, sample: "Fri Jan 15 2027" },
  { name: "daysLeft", description: "Days left (number)", required: false, sample: "3" },
  { name: "daysLeftText", description: "Days left in words, e.g. \"3 days\" or \"1 day\"", required: false, sample: "3 days" },
];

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
};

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
