/**
 * Tenant-scoping classification used by the Prisma client extension
 * (`lib/db/extension.ts`).
 *
 * - STRICT_SCOPED: models whose `tenantId` is non-nullable. Every query MUST be
 *   bound to a tenant. Querying them in platform context (no tenantId) is a bug
 *   and throws.
 * - NULLABLE_SCOPED: models whose `tenantId` is nullable (rows can be
 *   platform-owned). In tenant context they are filtered to the tenant; in
 *   platform context the extension does not filter (platform may see all rows).
 *
 * Model names are the Prisma model names as passed to `$allOperations` (the
 * PascalCase model name, e.g. "TenantUser").
 */
export const STRICT_SCOPED: ReadonlySet<string> = new Set([
  "TenantUser",
  "Client",
  "PendingClientRegistration",
  "Template",
  "Station",
  "Tank",
  "PriceControl",
  "PriceChange",
  "CashMovement",
  "AnnouncementDismissal",
  "AccountingPeriod",
  "LedgerAccount",
  "Journal",
  "JournalLine",
  "JournalCounter",
  "SalesLog",
  "SalesPayment",
  "SalesPaymentReview",
  "DailyStockReport",
  "TankDipping",
  "Ticket",
  "Customer",
  "Waybill",
  "WaybillAllocation",
  "Pump",
  "Nozzle",
  "ShiftLog",
  "Expense",
  "Organization",
  "BankAccount",
  "StationBankAccount",
  "NotificationChannelSetting",
  "NotificationMessage",
  "NotificationDelivery",
  "ClientStationAccess",
  "ClientVehicle",
  "ClientDriver",
  "ClientFuelOrder",
  "ClientWalletLedger",
  "ClientInvoice",
  "ClientInvoiceLine",
  "ClientInvoiceCounter",
  "ClientInvoicePayment",
  "ClientKycDocument",
  "ClientMember",
  "TankStrappingChart",
  "Location",
  "Lane",
  "RateCard",
  // SEC-003: fleet & inventory core (previously unguarded).
  "VarianceLog",
  "WaybillDipping",
  "Supplier",
  "Depot",
  "Transporter",
  "Truck",
  "Driver",
  "ComplianceDocument",
  "TenantPolicy",
  "StationDay",
  "StateTransition",
  "StationDayTender",
  "Order",
  "Transport",
  "TransportLossLog",
  "TripIncident",
  "TripSettlement",
  "KpiStationDay",
  "KpiTenantDay",
  "Delivery",
  "Transaction",
  "DippingSession",
  "DippingClosing",
  "TruckMaintenanceHistory",
  // Billing (BIL-003): tenants read their own; platform context sees all.
  "BillingSubscription",
  "BillingSubscriptionItem",
  "BillingInvoice",
  "BillingInvoiceLine",
  "BillingPaymentAttempt",
  "TenantCreditEntry",
  "TenantAiSettings",
  "AiInteraction",
  "AiInsight",
  "DipCorrection",
  "TransportTripLeg",
  "DriverAssignment",
  "TransportInvitation",
  "StockMovement",
  // ARCH-009: offline sync
  "SyncCommand",
  "SyncChange",
  // DM-004: counterparties
  "Party",
  "PartyRole",
  "PartyDuplicateDismissal",
  // CON-004: coupon applied to a workspace
  "BillingCouponRedemption",
  // CON-006: broadcast recipients (the console and the sender job run in platform context).
  "CommsMessage",
  // BIL-011 / TEN-004: owner-requested workspace exports (the worker builds them in platform context).
  "WorkspaceExport",
  // DM-008: read models; DM-009: cut-over sign-offs
  "OrderPnlSnapshot",
  "PartyAgeing",
  "AiFactsDaily",
  "CutoverSignOff",
  // STN-002: tank readings (the day's tank sheet)
  "TankReading",
  // CON-014: legal document acceptances (counted across workspaces in the console, platform context)
  "LegalAcceptance",
  // FIN-007/008: bank statement reconciliation and the POS terminal register
  "PosTerminal",
  "BankStatement",
  "BankStatementLine",
  // FLT-010: driver trip cash; FLT-011: driver trip links, check-ins, proofs of delivery
  "TripCashLine",
  "TripCashSettlement",
  "DriverTripLink",
  "DriverCheckIn",
  "TripProofOfDelivery",
  // INV-003 transfers, STN-009 handovers, STN-011 litre tests, INV-004 tank forecasts (the forecast and due-alert jobs run in platform context)
  "StockTransfer",
  "ShiftHandover",
  "LitreTest",
  "TankForecast",
  // NOT-005: approval links sent in notifications
  "ActionLink",
  // FIN-011: tax profile, VAT/WHT rules, tax entries (tax report), NRS e-invoice submissions (the retry job runs in platform context)
  "TenantTaxProfile",
  "TaxRule",
  "TaxEntry",
  "EInvoiceSubmission",
  "EInvoiceNote",
  // FLT-012: transporter portal logins
  "TransporterMember",
  // STN-013: generators and the power log
  "Generator",
  "GeneratorLog",
  // FIN-003 collections log; FIN-011 VAT/WHT remittances; FIN-010 monthly export schedule (the senders run in platform context)
  "CollectionNote",
  "TaxRemittance",
  "AccountingExportSchedule",
  // Q1/Q2 (FIN-001/FIN-002): credit notes and write-offs on client invoices
  "ClientInvoiceAdjustment",
  // Q6 (BIL-013): an existing subscriber's old add-on price during the 30-day notice
  "BillingAddonPriceLock",
  // Q20: disputes on approved transporter settlements (adjustments on the next statement)
  "SettlementDispute",
  // R2-2 (EXC-001): staff paying back cash shortages charged to them
  "StaffReceivableRepayment",
  // ID-002 follow-up: approval limits per expense category or station
  "UserApprovalLimit",
  // SS-002: phone number checks by Termii one-time code
  "PhoneVerification",
]);

export const NULLABLE_SCOPED: ReadonlySet<string> = new Set([
  "RoleTemplate",
  "ActivityLog",
  // CON-009: support tickets (tenant users see their workspace's; the console and unmatched e-mail/WhatsApp senders run in platform context).
  "SupportTicket",
  "SupportTicketMessage",
  // ARCH-014: outbound webhooks (tenant endpoints; tenantId null = console endpoints; delivery and fan-out run in platform context).
  "WebhookEndpoint",
  "WebhookDelivery",
  "WebhookDeliveryAttempt",
]);

/**
 * Models that carry a `tenantId` but are deliberately NOT guarded by the
 * extension. Every entry needs a reason; tests/unit/scoped-models.test.ts
 * fails if a tenant-bearing model is in none of the three sets.
 */
export const SCOPE_EXEMPT: ReadonlyMap<string, string> = new Map([
  ["Session", "auth infrastructure; read via basePrisma before any context exists"],
  ["PasswordResetToken", "auth infrastructure; looked up by token hash pre-login"],
  ["OtpRequest", "auth infrastructure; looked up pre-login"],
  ["HandoffCode", "auth infrastructure; redeemed by code hash pre-login, always filtered by explicit tenantId"],
  ["Device", "auth infrastructure (ID-003); found by session or refresh token before any context exists, always filtered by userId"],
  ["TenantModule", "platform-owned entitlement rows; always filtered by explicit tenantId"],
  ["TenantSubscription", "platform-owned billing rows; always filtered by explicit tenantId"],
  ["OutboxEvent", "infrastructure; tenantId set explicitly by enqueue(); the relay is platform-wide"],
  ["IntegrityFinding", "platform-owned; written by the nightly integrity job, read in the console"],
  ["ImpersonationLog", "CON-012: platform-owned record of support sessions; written and read in the console"],
  ["DataSubjectRequest", "CON-012: platform-owned NDPA request tracker; tenantId names the person's workspace, read in the console"],
  ["FeatureFlag", "CON-011: platform-owned switches set in the console; read whole by a cached loader, always matched by explicit scope"],
  ["BillingSettlementLine", "BIL-015: platform-owned Yusr settlement lines; tenantId names the matched workspace (plain id, kept after deletion), read in the console"],
  ["TenantDeletion", "TEN-004: platform record of a carried-out workspace deletion; outlives the workspace (plain id, no foreign key)"],
  ["PlatformApproval", "CON-003: platform-owned four-eyes requests for console actions; tenantId names the workspace, read in the console"],
  ["PlatformNote", "CON-003: platform-owned staff notes about a workspace (never shown to it); tenantId names the workspace, read in the console"],
]);

/**
 * Child tables with NO tenantId column yet. They are only reachable through a
 * scoped parent relation; adding tenantId is tracked as DM migration work.
 */
export const UNSCOPED_CHILDREN: ReadonlyMap<string, string> = new Map<string, string>([
  ["RefreshToken", "ID-003: child of Device (auth infrastructure); redeemed by token hash before any context exists"],
  ["KioskPin", "ID-004: child of Device (auth infrastructure); checked by kiosk key before any context exists"],
]);

/** Platform-wide models with no tenant owner (QA-004 requires a reason). */
export const PLATFORM_GLOBAL: ReadonlyMap<string, string> = new Map([
  ["BillingPlan", "price catalogue shared by all tenants"],
  ["BillingPlanVersion", "price catalogue shared by all tenants"],
  ["BillingAddon", "price catalogue shared by all tenants"],
  ["WebhookEvent", "inbound provider events; tenant resolved while processing"],
  ["BillingInvoiceCounter", "platform-wide invoice number sequence"],
  ["ProcessedEvent", "outbox consumer idempotency keyed by event id"],
  ["JobRun", "worker schedule slots (platform jobs)"],
  ["PlatformSetting", "console-managed platform-wide settings"],
  ["IdempotencyRecord", "request replay store keyed by a hash of the caller's credential"],
  ["Announcement", "console banners targeted at segments of tenants"],
  ["CommsTemplate", "CON-007: console-managed message templates shared by all tenants"],
  ["CommsTemplateVersion", "CON-007: versions of the platform message templates"],
  ["DataSubjectRequestAction", "CON-012: append-only steps on a console-managed data subject request"],
  ["RestoreDrill", "OPS-008: platform backup restore drills (whole database, not per tenant)"],
  ["BillingSettlement", "BIL-015: Yusr settlement statements for the platform account"],
  ["SupportMacro", "CON-009: console canned replies shared by all support staff"],
  ["RetainedBillingInvoice", "TEN-004: anonymised platform invoices kept for the retention period after their workspace was deleted"],
  ["BillingCoupon", "CON-004: console-managed discount codes shared by all tenants"],
  ["BillingAddonPriceChange", "Q6 (BIL-013): console add-on price rises (catalogue history shared by all tenants)"],
  ["DsrExport", "Q4 follow-up (CON-012): archives answering a console-managed data subject request (the request names the workspace)"],
]);

export function isScopedModel(model: string | undefined): boolean {
  if (!model) return false;
  return STRICT_SCOPED.has(model) || NULLABLE_SCOPED.has(model);
}
