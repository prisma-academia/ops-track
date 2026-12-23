-- ARCH-012: composite tenant foreign keys + Postgres row level security pilot
-- on three contexts (notifications, client_invoicing, ai). Additive only.
-- The Prisma tenant guard (lib/db/extension.ts) stays the primary wall.

-- ---------------------------------------------------------------------------
-- 1. Parent keys: UNIQUE (tenantId, id) so children can reference both.
-- ---------------------------------------------------------------------------

-- CreateIndex
CREATE UNIQUE INDEX "Client_tenantId_id_key" ON "Client"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_fuel_orders_tenantId_id_key" ON "client_fuel_orders"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_invoices_tenantId_id_key" ON "client_invoices"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_messages_tenantId_id_key" ON "notification_messages"("tenantId", "id");

-- ---------------------------------------------------------------------------
-- 2. Composite tenant FKs (database-only; schema.prisma keeps the single
--    column relations, prisma/check-drift.mjs lists these as DB_ONLY).
--    They sit beside the existing single column FKs: a child can no longer
--    point at a parent of another tenant. Added NOT VALID so new rows are
--    checked at once; existing rows are validated below, and a deployment
--    with old cross-tenant links (see the DM-011 integrity job) keeps the
--    constraint NOT VALID with a warning instead of failing the migration.
-- ---------------------------------------------------------------------------

ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_tenant_message_fkey"
  FOREIGN KEY ("tenantId", "messageId") REFERENCES "notification_messages"("tenantId", "id")
  ON DELETE CASCADE NOT VALID;

ALTER TABLE "client_invoices" ADD CONSTRAINT "client_invoices_tenant_client_fkey"
  FOREIGN KEY ("tenantId", "clientId") REFERENCES "Client"("tenantId", "id")
  ON DELETE CASCADE NOT VALID;

ALTER TABLE "client_invoice_lines" ADD CONSTRAINT "client_invoice_lines_tenant_invoice_fkey"
  FOREIGN KEY ("tenantId", "invoiceId") REFERENCES "client_invoices"("tenantId", "id")
  ON DELETE CASCADE NOT VALID;

ALTER TABLE "client_invoice_lines" ADD CONSTRAINT "client_invoice_lines_tenant_fuel_order_fkey"
  FOREIGN KEY ("tenantId", "fuelOrderId") REFERENCES "client_fuel_orders"("tenantId", "id")
  ON DELETE RESTRICT NOT VALID;

ALTER TABLE "client_invoice_payments" ADD CONSTRAINT "client_invoice_payments_tenant_invoice_fkey"
  FOREIGN KEY ("tenantId", "invoiceId") REFERENCES "client_invoices"("tenantId", "id")
  ON DELETE CASCADE NOT VALID;

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('notification_deliveries', 'notification_deliveries_tenant_message_fkey'),
      ('client_invoices', 'client_invoices_tenant_client_fkey'),
      ('client_invoice_lines', 'client_invoice_lines_tenant_invoice_fkey'),
      ('client_invoice_lines', 'client_invoice_lines_tenant_fuel_order_fkey'),
      ('client_invoice_payments', 'client_invoice_payments_tenant_invoice_fkey')
    ) AS t(tbl, con)
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %I VALIDATE CONSTRAINT %I', c.tbl, c.con);
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE WARNING 'ARCH-012: % has rows linked across tenants; % stays NOT VALID until they are fixed', c.tbl, c.con;
    END;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. RLS session helpers. The app opts in per transaction and per context:
--      SELECT set_config('app.tenant_id', '<tenant>', true),
--             set_config('app.rls_contexts', 'notifications,ai', true);
--    (lib/db/rls.ts). Unset = the policies let every row through, so the
--    app, workers, migrations and scripts behave exactly as before.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_rls_enforced(ctx text) RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT ctx = ANY (string_to_array(coalesce(current_setting('app.rls_contexts', true), ''), ',')) $$;

CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '') $$;

-- ---------------------------------------------------------------------------
-- 4. Policies. Enforced: only rows of app.tenant_id are visible or writable;
--    no tenant bound = no rows (fail closed). The helper calls are wrapped in
--    (SELECT ...) so Postgres evaluates them once per statement (initPlan)
--    and the existing (tenantId, ...) indexes keep serving the filter.
--    ENABLE without FORCE: the table owner (migrations, backups) is not
--    subject; enforcement starts when the runtime connects as a non-owner
--    role without BYPASSRLS (todov1/15, opstrack_app).
-- ---------------------------------------------------------------------------

-- notifications
ALTER TABLE "notification_channel_settings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "notification_channel_settings_tenant_wall" ON "notification_channel_settings" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('notifications')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('notifications')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "notification_messages" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "notification_messages_tenant_wall" ON "notification_messages" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('notifications')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('notifications')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "notification_deliveries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "notification_deliveries_tenant_wall" ON "notification_deliveries" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('notifications')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('notifications')) OR "tenantId" = (SELECT app_current_tenant()));

-- client_invoicing
ALTER TABLE "client_invoices" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "client_invoices_tenant_wall" ON "client_invoices" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "client_invoice_lines" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "client_invoice_lines_tenant_wall" ON "client_invoice_lines" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "client_invoice_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "client_invoice_payments_tenant_wall" ON "client_invoice_payments" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "client_invoice_counters" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "client_invoice_counters_tenant_wall" ON "client_invoice_counters" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('client_invoicing')) OR "tenantId" = (SELECT app_current_tenant()));

-- ai
ALTER TABLE "TenantAiSettings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "TenantAiSettings_tenant_wall" ON "TenantAiSettings" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('ai')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('ai')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "AiInteraction" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "AiInteraction_tenant_wall" ON "AiInteraction" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('ai')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('ai')) OR "tenantId" = (SELECT app_current_tenant()));

ALTER TABLE "AiInsight" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "AiInsight_tenant_wall" ON "AiInsight" AS PERMISSIVE FOR ALL
  USING (NOT (SELECT app_rls_enforced('ai')) OR "tenantId" = (SELECT app_current_tenant()))
  WITH CHECK (NOT (SELECT app_rls_enforced('ai')) OR "tenantId" = (SELECT app_current_tenant()));
