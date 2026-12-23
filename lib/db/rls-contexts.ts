/**
 * ARCH-012: the contexts in the Postgres row level security pilot.
 *
 * Each context lists the tables its policies cover (migration
 * `20261224002000_tenant_walls_rls_pilot`) and the console switch that opts a
 * workspace in (`lib/ops/flags.ts`, off by default). The names are the values
 * written to the `app.rls_contexts` session setting, so they must match the
 * `app_rls_enforced('<name>')` calls in the policies.
 *
 * Kept free of imports so the tenant guard (`lib/db/extension.ts`) can use it.
 */
export const RLS_CONTEXTS = {
  notifications: {
    flag: "rls_notifications",
    tables: ["notification_channel_settings", "notification_messages", "notification_deliveries"],
  },
  client_invoicing: {
    flag: "rls_client_invoicing",
    tables: ["client_invoices", "client_invoice_lines", "client_invoice_payments", "client_invoice_counters"],
  },
  ai: {
    flag: "rls_ai",
    tables: ["TenantAiSettings", "AiInteraction", "AiInsight"],
  },
} as const;

export type RlsContext = keyof typeof RLS_CONTEXTS;

export function isRlsContext(name: string): name is RlsContext {
  return Object.prototype.hasOwnProperty.call(RLS_CONTEXTS, name);
}

/**
 * Composite (tenantId, parentId) foreign keys added in the same migration.
 * The database now refuses a child row that points at another tenant's
 * parent, so the nightly integrity scan (DM-011) only has to look at legacy
 * rows (constraints left NOT VALID) for these relations.
 */
export const COMPOSITE_TENANT_FKS = [
  { constraint: "notification_deliveries_tenant_message_fkey", table: "notification_deliveries", column: "messageId", parentTable: "notification_messages" },
  { constraint: "client_invoices_tenant_client_fkey", table: "client_invoices", column: "clientId", parentTable: "Client" },
  { constraint: "client_invoice_lines_tenant_invoice_fkey", table: "client_invoice_lines", column: "invoiceId", parentTable: "client_invoices" },
  { constraint: "client_invoice_lines_tenant_fuel_order_fkey", table: "client_invoice_lines", column: "fuelOrderId", parentTable: "client_fuel_orders" },
  { constraint: "client_invoice_payments_tenant_invoice_fkey", table: "client_invoice_payments", column: "invoiceId", parentTable: "client_invoices" },
] as const;
