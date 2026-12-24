import type { Operation } from "@/lib/api/openapi";
import * as clientDriverCode from "@/app/api/client/drivers/[id]/code/route";
import * as clientDriverPin from "@/app/api/client/drivers/[id]/pin/route";
import * as clientFuelOrders from "@/app/api/client/fuel-orders/route";
import * as clientFuelOrder from "@/app/api/client/fuel-orders/[id]/route";
import * as clientKyc from "@/app/api/client/kyc/route";
import * as clientKycSubmit from "@/app/api/client/kyc/submit/route";
import * as dispensePreview from "@/app/api/tenant/clients/dispense/preview/route";
import * as dispenseOne from "@/app/api/tenant/clients/dispense/[id]/route";
import * as clientAccount from "@/app/api/tenant/clients/[id]/account/route";
import * as creditHold from "@/app/api/tenant/clients/[id]/credit-hold/route";
import * as clientPayments from "@/app/api/tenant/clients/[id]/payments/route";
import * as settlement from "@/app/api/tenant/fleet/settlements/[settlementId]/route";
import * as openingBalances from "@/app/api/tenant/ledger/opening-balances/route";
import * as measurementMode from "@/app/api/tenant/policy/measurement-mode/route";
import * as strappingCompute from "@/app/api/tenant/stations/[id]/tanks/[tankId]/strapping/compute/route";
import * as strapping from "@/app/api/tenant/stations/[id]/tanks/[tankId]/strapping/route";
import * as locations from "@/app/api/tenant/fleet/locations/route";
import * as locationClusters from "@/app/api/tenant/fleet/locations/clusters/route";
import * as lanes from "@/app/api/tenant/fleet/lanes/route";
import * as rateCards from "@/app/api/tenant/fleet/lanes/[id]/rate-cards/route";
import * as refresh from "@/app/api/auth/refresh/route";
import * as tenantDevices from "@/app/api/tenant/devices/route";
import * as tenantDevice from "@/app/api/tenant/devices/[id]/route";
import * as clientDevices from "@/app/api/client/devices/route";
import * as clientDevice from "@/app/api/client/devices/[id]/route";
import * as kiosks from "@/app/api/tenant/kiosks/route";
import * as kiosk from "@/app/api/tenant/kiosks/[id]/route";
import * as kioskPins from "@/app/api/tenant/kiosks/[id]/pins/route";
import * as kioskRoster from "@/app/api/auth/kiosk/route";
import * as kioskSwitch from "@/app/api/auth/kiosk/switch/route";
import * as kioskLock from "@/app/api/auth/kiosk/lock/route";
import * as importTemplate from "@/app/api/tenant/imports/[entity]/template/route";
import * as importPreview from "@/app/api/tenant/imports/[entity]/preview/route";
import * as importApply from "@/app/api/tenant/imports/[entity]/route";
import * as onboarding from "@/app/api/tenant/onboarding/route";
import * as syncCommands from "@/app/api/tenant/sync/commands/route";
import * as syncChanges from "@/app/api/tenant/sync/changes/route";
import * as commsTemplates from "@/app/api/platform/comms-templates/route";
import * as commsTemplate from "@/app/api/platform/comms-templates/[id]/route";
import * as commsDraft from "@/app/api/platform/comms-templates/[id]/draft/route";
import * as commsPreview from "@/app/api/platform/comms-templates/[id]/preview/route";
import * as commsPublish from "@/app/api/platform/comms-templates/[id]/versions/[versionId]/publish/route";
import * as commsRollback from "@/app/api/platform/comms-templates/[id]/rollback/route";
import * as commsUnpublish from "@/app/api/platform/comms-templates/[id]/unpublish/route";
import * as backups from "@/app/api/platform/backups/route";
import * as backupDrills from "@/app/api/platform/backups/drills/route";
import * as parties from "@/app/api/tenant/parties/route";
import * as party from "@/app/api/tenant/parties/[id]/route";
import * as partyDuplicates from "@/app/api/tenant/parties/duplicates/route";
import * as partyDismiss from "@/app/api/tenant/parties/duplicates/dismiss/route";
import * as partyMerge from "@/app/api/tenant/parties/merge/route";
import * as partyBackfill from "@/app/api/tenant/parties/backfill/route";
import * as broadcasts from "@/app/api/platform/broadcasts/route";
import * as broadcast from "@/app/api/platform/broadcasts/[id]/route";
import * as broadcastPreview from "@/app/api/platform/broadcasts/[id]/preview/route";
import * as broadcastTest from "@/app/api/platform/broadcasts/[id]/test/route";
import * as broadcastSchedule from "@/app/api/platform/broadcasts/[id]/schedule/route";
import * as broadcastCancel from "@/app/api/platform/broadcasts/[id]/cancel/route";
import * as broadcastDuplicate from "@/app/api/platform/broadcasts/[id]/duplicate/route";
import * as billingCredit from "@/app/api/platform/billing/tenants/[tenantId]/credit/route";
import * as billingExtend from "@/app/api/platform/billing/tenants/[tenantId]/extend/route";
import * as billingGift from "@/app/api/platform/billing/tenants/[tenantId]/gift/route";
import * as billingTrial from "@/app/api/platform/billing/tenants/[tenantId]/trial/route";
import * as invoiceVoid from "@/app/api/platform/billing/invoices/[id]/void/route";
import * as invoiceResend from "@/app/api/platform/billing/invoices/[id]/resend/route";
import * as period from "@/app/api/tenant/periods/[period]/route";
import * as ticketResolve from "@/app/api/tenant/tickets/[id]/resolve/route";
import * as approvalLimit from "@/app/api/tenant/users/[id]/approval-limit/route";
import * as notificationPrefs from "@/app/api/tenant/users/me/notification-preferences/route";
import * as entitlements from "@/app/api/tenant/entitlements/route";
import * as workspaceExports from "@/app/api/tenant/workspace/exports/route";
import * as workspaceExportDownload from "@/app/api/tenant/workspace/exports/[id]/download/route";
import * as workspaceDelete from "@/app/api/tenant/workspace/delete/route";
import * as registerPlans from "@/app/api/auth/register/plans/route";
import * as registerSlug from "@/app/api/auth/register/slug/route";
import * as ageing from "@/app/api/tenant/ageing/route";
import * as feeVariance from "@/app/api/tenant/ledger/fee-variance/route";
import * as rateSuggestion from "@/app/api/tenant/fleet/rate-suggestion/route";
import * as ledgerPnl from "@/app/api/tenant/ledger/pnl/route";
import * as ledgerPnlLines from "@/app/api/tenant/ledger/pnl/lines/route";
import * as ownerDrawings from "@/app/api/tenant/ledger/owner-drawings/route";
import * as ownerDrawingVoid from "@/app/api/tenant/ledger/owner-drawings/[id]/void/route";
import * as expenseVoid from "@/app/api/tenant/expenses/[id]/void/route";
import * as fleetExpenseVoid from "@/app/api/tenant/fleet/expenses/[expenseId]/void/route";
import * as arrivalPhotos from "@/app/api/tenant/waybills/[id]/arrival-photos/route";
import * as dayTankSheet from "@/app/api/tenant/stations/[id]/days/[dayId]/tank-sheet/route";
import * as tenantSessions from "@/app/api/tenant/sessions/route";
import * as tenantSession from "@/app/api/tenant/sessions/[id]/route";
import * as clientSessions from "@/app/api/client/sessions/route";
import * as clientSession from "@/app/api/client/sessions/[id]/route";
import * as kioskDevice from "@/app/api/auth/kiosk/device/route";
import * as reservedSlugs from "@/app/api/platform/reserved-slugs/route";
import * as reservedSlug from "@/app/api/platform/reserved-slugs/[slug]/route";
import * as trucksExport from "@/app/api/tenant/fleet/trucks/export/route";
import * as legalStatus from "@/app/api/tenant/legal/route";
import * as legalAccept from "@/app/api/tenant/legal/accept/route";
import * as staffSessions from "@/app/api/platform/sessions/route";
import * as staffSessionRevoke from "@/app/api/platform/sessions/revoke/route";
import * as outboxRetryFailed from "@/app/api/platform/operations/outbox/retry-failed/route";
import * as securitySignIns from "@/app/api/platform/security/sign-ins/route";
import * as billingSettlements from "@/app/api/platform/billing/settlements/route";
import * as billingSettlement from "@/app/api/platform/billing/settlements/[id]/route";
import * as billingSettlementReview from "@/app/api/platform/billing/settlements/[id]/review/route";
import * as billingSettlementsExport from "@/app/api/platform/billing/settlements/export/route";
import * as billingRevenue from "@/app/api/platform/billing/revenue/route";
import * as billingRevenueExport from "@/app/api/platform/billing/revenue/export/route";
import * as securityUnlockAccount from "@/app/api/platform/security/locked-accounts/unlock/route";
import * as consoleSearchRoute from "@/app/api/platform/search/route";
import * as aiOps from "@/app/api/platform/ai-ops/route";
import * as tenantSupportTickets from "@/app/api/tenant/support/tickets/route";
import * as tenantSupportTicket from "@/app/api/tenant/support/tickets/[id]/route";
import * as tenantSupportReply from "@/app/api/tenant/support/tickets/[id]/messages/route";
import * as tenantSupportRating from "@/app/api/tenant/support/tickets/[id]/rating/route";
import * as supportTickets from "@/app/api/platform/support/tickets/route";
import * as supportTicket from "@/app/api/platform/support/tickets/[id]/route";
import * as supportTicketMessages from "@/app/api/platform/support/tickets/[id]/messages/route";
import * as supportMacros from "@/app/api/platform/support/macros/route";
import * as supportMacro from "@/app/api/platform/support/macros/[id]/route";
import * as supportEmailInbound from "@/app/api/webhooks/support-email/route";
import * as tenantDeletions from "@/app/api/platform/tenants/deletions/route";
import * as tenantDeletionRetry from "@/app/api/platform/tenants/[id]/deletion/retry/route";
import * as clientMembers from "@/app/api/client/members/route";
import * as clientMember from "@/app/api/client/members/[id]/route";
import * as clientMemberLink from "@/app/api/client/members/[id]/link/route";
import * as clientInvite from "@/app/api/auth/client-invite/route";
import * as clientStatementExport from "@/app/api/client/statement/export/route";
import * as offlineAllowances from "@/app/api/tenant/clients/offline-allowances/route";
import * as priceMarginImpact from "@/app/api/tenant/stations/[id]/prices/margin-impact/route";
import * as roleDrift from "@/app/api/tenant/users/role-drift/route";
import * as reapplyRole from "@/app/api/tenant/users/[id]/reapply-role/route";
import * as impersonationOpen from "@/app/api/platform/impersonations/[id]/open/route";
import * as supportSession from "@/app/api/tenant/support-session/route";
import * as bankStatements from "@/app/api/tenant/finance/bank-statements/route";
import * as bankReconciliation from "@/app/api/tenant/finance/bank-reconciliation/route";
import * as bankReconLine from "@/app/api/tenant/finance/bank-reconciliation/lines/[id]/route";
import * as bankReconAuto from "@/app/api/tenant/finance/bank-reconciliation/auto/route";
import * as posTerminals from "@/app/api/tenant/pos-terminals/route";
import * as posTerminal from "@/app/api/tenant/pos-terminals/[id]/route";
import * as posSettlements from "@/app/api/tenant/pos-terminals/settlements/route";
import * as clientPaymentCode from "@/app/api/tenant/clients/[id]/payment-code/route";
import * as accountingExports from "@/app/api/tenant/finance/exports/route";
import * as accountMapping from "@/app/api/tenant/finance/account-mapping/route";
import * as fleetExposure from "@/app/api/tenant/fleet/exposure/route";
import * as fleetLaneAnalytics from "@/app/api/tenant/fleet/lane-analytics/route";
import * as fleetLaneTerms from "@/app/api/tenant/fleet/lanes/[id]/route";
import * as tripCashLines from "@/app/api/tenant/fleet/transports/[id]/cash/route";
import * as tripCashLine from "@/app/api/tenant/fleet/transports/[id]/cash/[lineId]/route";
import * as tripCashSettlement from "@/app/api/tenant/fleet/transports/[id]/cash/settlement/route";
import * as tripDriverLink from "@/app/api/tenant/fleet/transports/[id]/driver-link/route";
import * as driverTripCard from "@/app/api/tenant/driver-trip/[token]/route";
import * as driverTripCheckIns from "@/app/api/tenant/driver-trip/[token]/check-ins/route";
import * as driverTripPod from "@/app/api/tenant/driver-trip/[token]/pod/route";
import * as stockTransfers from "@/app/api/tenant/stock-transfers/route";
import * as stockTransfer from "@/app/api/tenant/stock-transfers/[id]/route";
import * as stationHandovers from "@/app/api/tenant/stations/[id]/handovers/route";
import * as stationHandover from "@/app/api/tenant/stations/[id]/handovers/[handoverId]/route";
import * as litreTests from "@/app/api/tenant/stations/[id]/litre-tests/route";
import * as compliancePack from "@/app/api/tenant/stations/[id]/compliance-pack/route";
import * as tankForecasts from "@/app/api/tenant/forecasts/route";
import * as inboxStream from "@/app/api/tenant/notifications/stream/route";
import * as actionLinks from "@/app/api/tenant/action-links/route";
import * as smsWebhook from "@/app/api/webhooks/sms/route";
import * as tenantHealthTable from "@/app/api/platform/tenant-health/route";
import * as tenantHealthExport from "@/app/api/platform/tenant-health/export/route";
import * as attendantScorecards from "@/app/api/tenant/stations/scorecards/route";
import * as entitySearch from "@/app/api/tenant/search/route";
import * as documentPdf from "@/app/api/tenant/documents/[kind]/[id]/route";
import * as documentShare from "@/app/api/tenant/documents/[kind]/[id]/share/route";
import * as documentShared from "@/app/api/tenant/documents/shared/[token]/route";
import * as outWebhooks from "@/app/api/tenant/webhooks/route";
import * as outWebhook from "@/app/api/tenant/webhooks/[id]/route";
import * as outWebhookRotate from "@/app/api/tenant/webhooks/[id]/rotate-secret/route";
import * as outWebhookTest from "@/app/api/tenant/webhooks/[id]/test/route";
import * as outWebhookDeliveries from "@/app/api/tenant/webhooks/deliveries/route";
import * as outWebhookDelivery from "@/app/api/tenant/webhooks/deliveries/[id]/route";
import * as outWebhookReplay from "@/app/api/tenant/webhooks/deliveries/[id]/replay/route";
import * as consoleWebhooks from "@/app/api/platform/webhooks/route";
import * as consoleWebhook from "@/app/api/platform/webhooks/[id]/route";
import * as consoleWebhookRotate from "@/app/api/platform/webhooks/[id]/rotate-secret/route";
import * as consoleWebhookTest from "@/app/api/platform/webhooks/[id]/test/route";
import * as consoleWebhookDeliveries from "@/app/api/platform/webhooks/deliveries/route";
import * as consoleWebhookDelivery from "@/app/api/platform/webhooks/deliveries/[id]/route";
import * as consoleWebhookReplay from "@/app/api/platform/webhooks/deliveries/[id]/replay/route";
import * as taxSettings from "@/app/api/tenant/finance/tax/settings/route";
import * as taxRules from "@/app/api/tenant/finance/tax/rules/route";
import * as taxRule from "@/app/api/tenant/finance/tax/rules/[id]/route";
import * as taxReport from "@/app/api/tenant/finance/tax/report/route";
import * as invoiceEInvoice from "@/app/api/tenant/clients/invoices/[id]/e-invoice/route";
// FLT-012: transporter portal
import * as partnerLogin from "@/app/api/partner/login/route";
import * as partnerLogout from "@/app/api/partner/logout/route";
import * as partnerAcceptInvite from "@/app/api/partner/accept-invite/route";
import * as partnerOverview from "@/app/api/partner/overview/route";
import * as partnerFleet from "@/app/api/partner/fleet/route";
import * as partnerTrips from "@/app/api/partner/trips/route";
import * as partnerSettlements from "@/app/api/partner/settlements/route";
import * as partnerSettlementDispute from "@/app/api/partner/settlements/[id]/dispute/route";
import * as partnerStatement from "@/app/api/partner/statement/route";
import * as partnerOffers from "@/app/api/partner/offers/route";
import * as partnerOfferAccept from "@/app/api/partner/offers/[id]/accept/route";
import * as partnerOfferDecline from "@/app/api/partner/offers/[id]/decline/route";
import * as partnerMembers from "@/app/api/partner/members/route";
import * as partnerMember from "@/app/api/partner/members/[id]/route";
import * as partnerMemberLink from "@/app/api/partner/members/[id]/link/route";
import * as transporterPortalMembers from "@/app/api/tenant/fleet/transporters/[id]/portal-members/route";
import * as transporterPortalMember from "@/app/api/tenant/fleet/transporters/[id]/portal-members/[memberId]/route";
import * as transporterPortalMemberLink from "@/app/api/tenant/fleet/transporters/[id]/portal-members/[memberId]/link/route";
import * as stationGenerators from "@/app/api/tenant/stations/[id]/generators/route";
import * as stationGenerator from "@/app/api/tenant/stations/[id]/generators/[generatorId]/route";
import * as generatorLogs from "@/app/api/tenant/stations/[id]/generator-logs/route";
import * as generatorLog from "@/app/api/tenant/stations/[id]/generator-logs/[logId]/route";
import * as generatorReport from "@/app/api/tenant/generators/report/route";
import * as conOperations from "@/app/api/platform/operations/route";
import * as conAuditLog from "@/app/api/platform/audit-log/route";
import * as conAuditExport from "@/app/api/platform/audit-log/export/route";
import * as conInvoice from "@/app/api/platform/billing/invoices/[id]/route";
import * as conInvoices from "@/app/api/platform/billing/invoices/route";
import * as conPayments from "@/app/api/platform/billing/payments/route";
import * as conTenantBilling from "@/app/api/platform/billing/tenants/[tenantId]/route";
import * as conTenantCoupon from "@/app/api/platform/billing/tenants/[tenantId]/coupon/route";
import * as conVersion from "@/app/api/platform/billing/versions/[id]/route";
import * as conWebhookRetry from "@/app/api/platform/billing/webhooks/[id]/retry/route";
import * as conWebhookAck from "@/app/api/platform/billing/webhooks/[id]/ack/route";
import * as conCoupon from "@/app/api/platform/billing/coupons/[id]/route";
import * as conCoupons from "@/app/api/platform/billing/coupons/route";
import * as conAddon from "@/app/api/platform/billing/addons/[code]/route";
import * as conOutboxRequeue from "@/app/api/platform/billing/outbox/[id]/requeue/route";
import * as conPlan from "@/app/api/platform/billing/plans/[code]/route";
import * as conPlanVersions from "@/app/api/platform/billing/plans/[code]/versions/route";
import * as conBillingPolicy from "@/app/api/platform/billing/policy/route";
import * as conBilling from "@/app/api/platform/billing/route";
import * as conApprovals from "@/app/api/platform/approvals/route";
import * as conApproval from "@/app/api/platform/approvals/[id]/route";
import * as conDsr from "@/app/api/platform/dsr/[id]/route";
import * as conDsrs from "@/app/api/platform/dsr/route";
import * as conImpersonationEnd from "@/app/api/platform/impersonations/[id]/end/route";
import * as conImpersonations from "@/app/api/platform/impersonations/route";
import * as conFlag from "@/app/api/platform/operations/flags/[key]/route";
import * as conJobRun from "@/app/api/platform/operations/jobs/[name]/run/route";
import * as conOutboxDiscard from "@/app/api/platform/operations/outbox/[id]/discard/route";
import * as conOutboxRetry from "@/app/api/platform/operations/outbox/[id]/retry/route";
import * as conWebhookReplay from "@/app/api/platform/operations/webhooks/[id]/replay/route";
import * as conLegal from "@/app/api/platform/settings/legal/route";
import * as conSecurity from "@/app/api/platform/settings/security/route";
import * as conLifecycle from "@/app/api/platform/tenants/[id]/lifecycle/route";
import * as conTenantOverview from "@/app/api/platform/tenants/[id]/overview/route";
import * as conStaffRole from "@/app/api/platform/users/[id]/staff-role/route";
import * as conStaffMfa from "@/app/api/platform/users/[id]/mfa/route";
import * as conStaffPermissions from "@/app/api/platform/users/[id]/permissions/route";
import * as conStaffApplyRole from "@/app/api/platform/users/[id]/apply-role/route";
import * as conRoleTemplates from "@/app/api/platform/role-templates/route";
import * as conRoleTemplate from "@/app/api/platform/role-templates/[id]/route";
import * as conSubscriptions from "@/app/api/platform/subscriptions/route";
import * as conSubscription from "@/app/api/platform/subscriptions/[id]/route";
import * as conAnnouncements from "@/app/api/platform/announcements/route";
import * as conAnnouncement from "@/app/api/platform/announcements/[id]/route";
import * as conDemoRequests from "@/app/api/platform/demo-requests/route";
import * as conDemoRequest from "@/app/api/platform/demo-requests/[id]/route";
import * as conHealth from "@/app/api/platform/health/route";
import * as conSlugCheck from "@/app/api/platform/slugs/check/route";
import * as cronBilling from "@/app/api/platform/cron/billing/route";
import * as cronIntegrity from "@/app/api/platform/cron/integrity/route";
import * as cronOutbox from "@/app/api/platform/cron/outbox/route";
import * as cronRetention from "@/app/api/platform/cron/retention/route";
import * as cronMorningBrief from "@/app/api/platform/cron/morning-brief/route";
import * as cronExpireSubscriptions from "@/app/api/platform/cron/expire-subscriptions/route";
import * as cronExpireTrials from "@/app/api/platform/cron/expire-trials/route";
import * as cronWarnTrials from "@/app/api/platform/cron/warn-trials/route";
import * as fltIncident from "@/app/api/tenant/fleet/incidents/[incidentId]/route";
import * as fltPaymentUpload from "@/app/api/tenant/fleet/payments/upload/route";
import * as fltTransporterStatement from "@/app/api/tenant/fleet/transporters/[id]/statement/route";
import * as fltTripSettlement from "@/app/api/tenant/fleet/transports/[id]/settlement/route";
import * as fltLedgerDeliveries from "@/app/api/tenant/fleet/ledger/deliveries/route";
import * as fltLedgerExpenses from "@/app/api/tenant/fleet/ledger/expenses/route";
import * as fltLedgerTransports from "@/app/api/tenant/fleet/ledger/transports/route";
import * as fltTripIncidents from "@/app/api/tenant/fleet/transports/[id]/incidents/route";
import * as fltTripMilestones from "@/app/api/tenant/fleet/transports/[id]/milestones/route";
import * as fltTripLegStatus from "@/app/api/tenant/fleet/transports/[id]/trip-legs/[legId]/status/route";
import * as migClientDriversOne from "@/app/api/client/drivers/[id]/route";
import * as migClientDrivers from "@/app/api/client/drivers/route";
import * as migClientKycUpload from "@/app/api/client/kyc/upload/route";
import * as migClientProfile from "@/app/api/client/profile/route";
import * as migClientVehiclesOne from "@/app/api/client/vehicles/[id]/route";
import * as migClientVehicles from "@/app/api/client/vehicles/route";
import * as migClientsDriversOne from "@/app/api/tenant/clients/[id]/drivers/[driverId]/route";
import * as migClientsDrivers from "@/app/api/tenant/clients/[id]/drivers/route";
import * as migClientsKycOne from "@/app/api/tenant/clients/[id]/kyc/[docId]/route";
import * as migClientsResetPassword from "@/app/api/tenant/clients/[id]/reset-password/route";
import * as migClientsOne from "@/app/api/tenant/clients/[id]/route";
import * as migClientsStations from "@/app/api/tenant/clients/[id]/stations/route";
import * as migClientsVehiclesOne from "@/app/api/tenant/clients/[id]/vehicles/[vehicleId]/route";
import * as migClientsVehicles from "@/app/api/tenant/clients/[id]/vehicles/route";
import * as migClientsDispenseLookup from "@/app/api/tenant/clients/dispense/lookup/route";
import * as migClientsDispense from "@/app/api/tenant/clients/dispense/route";
import * as migClientsInvoicesOne from "@/app/api/tenant/clients/invoices/[id]/route";
import * as migClientsInvoices from "@/app/api/tenant/clients/invoices/route";
import * as migClientsInvoicesRun from "@/app/api/tenant/clients/invoices/run/route";
import * as migClients from "@/app/api/tenant/clients/route";
import * as migStationOneActivityLogs from "@/app/api/tenant/stations/[id]/activity-logs/route";
import * as migStationsCashOne from "@/app/api/tenant/stations/[id]/cash/[movementId]/route";
import * as migStationsCash from "@/app/api/tenant/stations/[id]/cash/route";
import * as migStationsDaysActions from "@/app/api/tenant/stations/[id]/days/[dayId]/actions/route";
import * as migStationsDaysPayments from "@/app/api/tenant/stations/[id]/days/[dayId]/payments/route";
import * as migStationsDaysOne from "@/app/api/tenant/stations/[id]/days/[dayId]/route";
import * as migStationsDaysTendersOne from "@/app/api/tenant/stations/[id]/days/[dayId]/tenders/[tenderId]/route";
import * as migStationsDaysTenders from "@/app/api/tenant/stations/[id]/days/[dayId]/tenders/route";
import * as migStationsDays from "@/app/api/tenant/stations/[id]/days/route";
import * as migStationsDippings from "@/app/api/tenant/stations/[id]/dippings/route";
import * as migStationsDippingSessionsClosingsCorrect from "@/app/api/tenant/stations/[id]/dipping-sessions/[sessionId]/closings/[closingId]/correct/route";
import * as migStationsDippingSessionsClosings from "@/app/api/tenant/stations/[id]/dipping-sessions/[sessionId]/closings/route";
import * as migStationsDippingSessionsCorrect from "@/app/api/tenant/stations/[id]/dipping-sessions/[sessionId]/correct/route";
import * as migStationsDippingSessionsOne from "@/app/api/tenant/stations/[id]/dipping-sessions/[sessionId]/route";
import * as migStationsDippingSessions from "@/app/api/tenant/stations/[id]/dipping-sessions/route";
import * as migStationsExpensesOne from "@/app/api/tenant/stations/[id]/expenses/[expenseId]/route";
import * as migStationsExpenses from "@/app/api/tenant/stations/[id]/expenses/route";
import * as migStationsLocationPhoto from "@/app/api/tenant/stations/[id]/location-photo/route";
import * as migStationsPrices from "@/app/api/tenant/stations/[id]/prices/route";
import * as migStationsPumps from "@/app/api/tenant/stations/[id]/pumps/route";
import * as migStationsOne from "@/app/api/tenant/stations/[id]/route";
import * as migStationsSalesLogsCorrectPrice from "@/app/api/tenant/stations/[id]/sales-logs/[salesLogId]/correct-price/route";
import * as migStationsSalesLogsEdit from "@/app/api/tenant/stations/[id]/sales-logs/[salesLogId]/edit/route";
import * as migStationsSalesLogsPaymentsOne from "@/app/api/tenant/stations/[id]/sales-logs/[salesLogId]/payments/[paymentId]/route";
import * as migStationsSalesLogsOne from "@/app/api/tenant/stations/[id]/sales-logs/[salesLogId]/route";
import * as migStationsSalesLogs from "@/app/api/tenant/stations/[id]/sales-logs/route";
import * as migStationsShiftsClose from "@/app/api/tenant/stations/[id]/shifts/[shiftId]/close/route";
import * as migStationsShiftsEdit from "@/app/api/tenant/stations/[id]/shifts/[shiftId]/edit/route";
import * as migStationsShiftsReconcile from "@/app/api/tenant/stations/[id]/shifts/[shiftId]/reconcile/route";
import * as migStationsShifts from "@/app/api/tenant/stations/[id]/shifts/route";
import * as migStationsStaff from "@/app/api/tenant/stations/[id]/staff/route";
import * as migStationsStockReports from "@/app/api/tenant/stations/[id]/stock-reports/route";
import * as migStationsTanksOne from "@/app/api/tenant/stations/[id]/tanks/[tankId]/route";
import * as migStationsTanksStockMovements from "@/app/api/tenant/stations/[id]/tanks/[tankId]/stock-movements/route";
import * as migStationsTanks from "@/app/api/tenant/stations/[id]/tanks/route";
import * as migStationsTicketsOne from "@/app/api/tenant/stations/[id]/tickets/[ticketId]/route";
import * as migStationsTickets from "@/app/api/tenant/stations/[id]/tickets/route";
import * as migStationsWaybills from "@/app/api/tenant/stations/[id]/waybills/route";
import * as migStationsActivityLogs from "@/app/api/tenant/stations/activity-logs/route";
import * as migStations from "@/app/api/tenant/stations/route";
import * as migStationsStats from "@/app/api/tenant/stations/stats/route";
import * as migStationsStock from "@/app/api/tenant/stations/stock/route";
import * as broadcastMessages from "@/app/api/platform/broadcasts/[id]/messages/route";
import * as broadcastMessagesExport from "@/app/api/platform/broadcasts/[id]/messages/export/route";
import * as consoleTenantNotes from "@/app/api/platform/tenants/[id]/notes/route";
import * as consoleTenantNote from "@/app/api/platform/tenants/[id]/notes/[noteId]/route";
import * as partyRoles from "@/app/api/tenant/parties/[id]/roles/route";
import * as partyRole from "@/app/api/tenant/parties/[id]/roles/[roleId]/route";
import * as partyUnmerge from "@/app/api/tenant/parties/[id]/unmerge/route";
import * as fltTransporterStatementExport from "@/app/api/tenant/fleet/transporters/[id]/statement/export/route";
import * as partnerStatementExport from "@/app/api/partner/statement/export/route";
import * as partnerTrip from "@/app/api/partner/trips/[id]/route";
import * as partnerForgotPassword from "@/app/api/partner/forgot-password/route";
import * as partnerSessions from "@/app/api/partner/sessions/route";
import * as partnerSession from "@/app/api/partner/sessions/[id]/route";
import * as fltComplianceRegister from "@/app/api/tenant/fleet/compliance-documents/register/route";
import * as fltDriverCash from "@/app/api/tenant/fleet/drivers/[id]/cash/route";
import * as fltExposureExport from "@/app/api/tenant/fleet/exposure/export/route";
import * as fltTransporterBalances from "@/app/api/tenant/fleet/transporters/balances/route";
import * as driverTripIncidents from "@/app/api/tenant/driver-trip/[token]/incidents/route";
import * as financeInvoiceRemind from "@/app/api/tenant/finance/invoices/[id]/remind/route";
import * as ledgerPnlExport from "@/app/api/tenant/ledger/pnl/export/route";
import * as consoleBackupPartitions from "@/app/api/platform/backups/partitions/route";
import * as feeVarianceExport from "@/app/api/tenant/ledger/fee-variance/export/route";
import * as clientLowBalanceAlerts from "@/app/api/client/alerts/route";
import * as clientAnalyticsCsvExport from "@/app/api/client/analytics/export/route";
import * as roleDriftBulkReapply from "@/app/api/tenant/users/role-drift/reapply/route";
import * as tenantMfaStatus from "@/app/api/tenant/mfa/route";
import * as tenantMfaSetup from "@/app/api/tenant/mfa/setup/route";
import * as tenantMfaEnable from "@/app/api/tenant/mfa/enable/route";
import * as tenantMfaDisable from "@/app/api/tenant/mfa/disable/route";
import * as tenantUserMfaReset from "@/app/api/tenant/users/[id]/mfa/route";
import * as consoleWebhookSupport from "@/app/api/platform/webhooks/workspaces/route";
import * as archTenantWalls from "@/app/api/platform/operations/tenant-walls/route";
import * as excStaffReceivables from "@/app/api/tenant/exceptions/staff-receivables/route";
import * as driverTripPhotos from "@/app/api/tenant/driver-trip/[token]/photos/route";
import * as driverTripExpenses from "@/app/api/tenant/driver-trip/[token]/expenses/route";
import * as finReceiptEmail from "@/app/api/tenant/finance/receipts/[reference]/email/route";
import * as finCollectionNotes from "@/app/api/tenant/finance/collections/notes/route";
import * as finCollectionPromise from "@/app/api/tenant/finance/collections/notes/[id]/promise/route";
import * as finExportSchedule from "@/app/api/tenant/finance/exports/schedule/route";
import * as finExportScheduleSend from "@/app/api/tenant/finance/exports/schedule/send/route";
import * as finTaxRemittances from "@/app/api/tenant/finance/tax/remittances/route";
import * as finTaxRemittanceVoid from "@/app/api/tenant/finance/tax/remittances/[id]/void/route";
import * as clientDocumentPdfRoute from "@/app/api/client/documents/[kind]/[id]/route";
import * as clientFillApproveLink from "@/app/api/client/approve-link/route";
import * as aiOpsBudget from "@/app/api/platform/ai-ops/budget/route";
import * as tenantBillingInvoicePdf from "@/app/api/tenant/billing/invoices/[id]/pdf/route";
import * as consoleBillingInvoicePdf from "@/app/api/platform/billing/invoices/[id]/pdf/route";
import * as tenantBillingCoupon from "@/app/api/tenant/billing/coupon/route";
import * as tenantUserOpenWork from "@/app/api/tenant/users/[id]/open-work/route";
import * as consoleStaffRoleDrift from "@/app/api/platform/users/role-drift/route";
import * as opsTenantRestorePreview from "@/app/api/platform/operations/tenant-restore/preview/route";
import * as opsTenantRestoreCopy from "@/app/api/platform/operations/tenant-restore/copy/route";
import * as invoiceCreditNotesQ1 from "@/app/api/tenant/clients/invoices/[id]/credit-notes/route";
import * as tenantMfaPolicy from "@/app/api/tenant/mfa/policy/route";
import * as conSupportSessionUsers from "@/app/api/platform/impersonations/users/route";
import * as conDsrErase from "@/app/api/platform/dsr/[id]/erase/route";
import * as conDsrRetention from "@/app/api/platform/dsr/retention-policy/route";
import * as tenantWorkspaceModules from "@/app/api/tenant/workspace/modules/route";
import * as fleetSettlementDisputeDecide from "@/app/api/tenant/fleet/settlement-disputes/[disputeId]/route";
import * as fleetSettlementDisputesRaise from "@/app/api/tenant/fleet/settlements/[settlementId]/disputes/route";
import * as creditNoteEmailR21 from "@/app/api/tenant/clients/invoices/[id]/credit-notes/[noteId]/email/route";
import * as excStaffRepayments from "@/app/api/tenant/exceptions/staff-receivables/repayments/route";
import * as myAttendantScorecard from "@/app/api/tenant/stations/scorecards/me/route";
import * as tenantOwnershipTransfer from "@/app/api/tenant/users/[id]/transfer-ownership/route";
import * as tenantUserScopedLimits from "@/app/api/tenant/users/[id]/approval-limits/route";
import * as tenantUserScopedLimitRemove from "@/app/api/tenant/users/[id]/approval-limits/[limitId]/route";
import * as consoleStaffRoleReapply from "@/app/api/platform/users/role-drift/reapply/route";
import * as consoleStaffOpenWork from "@/app/api/platform/users/[id]/open-work/route";
import * as conDsrExport from "@/app/api/platform/dsr/[id]/export/route";
import * as conDsrExportDownload from "@/app/api/platform/dsr/[id]/export/download/route";
import * as termiiDeliveryWebhook from "@/app/api/webhooks/termii/route";
import * as phoneVerificationStart from "@/app/api/tenant/users/me/phone-verification/route";
import * as phoneVerificationConfirm from "@/app/api/tenant/users/me/phone-verification/confirm/route";
import * as conSmsProvider from "@/app/api/platform/sms-provider/route";
import * as conComplianceSettings from "@/app/api/platform/settings/compliance/route";

/**
 * ARCH-008: the operations published in /api/v1. A route joins when it is
 * written with `defineRoute` (its zod schemas are the contract). Paths are
 * relative to /api/v1.
 */
export const V1_OPERATIONS: Operation[] = [
  { method: "GET", path: "/client/drivers/[id]/code", tag: "Client portal", summary: "A driver's current pickup code", spec: clientDriverCode.GET.spec },
  { method: "POST", path: "/client/drivers/[id]/pin", tag: "Client portal", summary: "Set or reset a driver's PIN", spec: clientDriverPin.POST.spec },
  { method: "GET", path: "/client/fuel-orders", tag: "Client portal", summary: "List fuel orders", spec: clientFuelOrders.GET.spec },
  { method: "POST", path: "/client/fuel-orders/[id]", tag: "Client portal", summary: "Act on a fuel order", spec: clientFuelOrder.POST.spec },
  { method: "GET", path: "/client/kyc", tag: "Client portal", summary: "KYC profile and documents", spec: clientKyc.GET.spec },
  { method: "POST", path: "/client/kyc", tag: "Client portal", summary: "Save KYC details", spec: clientKyc.POST.spec },
  { method: "POST", path: "/client/kyc/submit", tag: "Client portal", summary: "Submit KYC for review", spec: clientKycSubmit.POST.spec },
  { method: "GET", path: "/tenant/clients/dispense/preview", tag: "Commercial", summary: "Preview a dispense to a client", spec: dispensePreview.GET.spec },
  { method: "POST", path: "/tenant/clients/dispense/[id]", tag: "Commercial", summary: "Act on a dispense", spec: dispenseOne.POST.spec },
  { method: "POST", path: "/tenant/clients/[id]/account", tag: "Commercial", summary: "Change a client's account terms", spec: clientAccount.POST.spec },
  { method: "POST", path: "/tenant/clients/[id]/credit-hold", tag: "Commercial", summary: "Put a client on or off credit hold", spec: creditHold.POST.spec },
  { method: "POST", path: "/tenant/clients/[id]/payments", tag: "Commercial", summary: "Record a payment received from a client", spec: clientPayments.POST.spec },
  { method: "PATCH", path: "/tenant/fleet/settlements/[settlementId]", tag: "Fleet", summary: "Review, approve or reject a trip settlement", spec: settlement.PATCH.spec },
  { method: "GET", path: "/tenant/ledger/opening-balances", tag: "Finance", summary: "Proposed opening balances and cut-over status", spec: openingBalances.GET.spec },
  { method: "POST", path: "/tenant/ledger/opening-balances", tag: "Finance", summary: "Post opening balances (once)", spec: openingBalances.POST.spec },
  { method: "GET", path: "/tenant/policy/measurement-mode", tag: "Station", summary: "Dual-run report: dips vs meters", spec: measurementMode.GET.spec },
  { method: "POST", path: "/tenant/policy/measurement-mode", tag: "Station", summary: "Change the measurement mode", spec: measurementMode.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/tanks/[tankId]/strapping", tag: "Station", summary: "A tank's strapping chart", spec: strapping.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/tanks/[tankId]/strapping", tag: "Station", summary: "Upload a strapping chart (CSV)", spec: strapping.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/tanks/[tankId]/strapping/compute", tag: "Station", summary: "Litres from a dip in cm", spec: strappingCompute.GET.spec },
  { method: "GET", path: "/tenant/fleet/locations", tag: "Fleet master data", summary: "List places", spec: locations.GET.spec },
  { method: "POST", path: "/tenant/fleet/locations", tag: "Fleet master data", summary: "Add a place", spec: locations.POST.spec },
  { method: "GET", path: "/tenant/fleet/locations/clusters", tag: "Fleet master data", summary: "Free-text places on older trips, grouped", spec: locationClusters.GET.spec },
  { method: "POST", path: "/tenant/fleet/locations/clusters", tag: "Fleet master data", summary: "Apply reviewed groups and link the trips", spec: locationClusters.POST.spec },
  { method: "GET", path: "/tenant/fleet/lanes", tag: "Fleet master data", summary: "Lanes and their current rates", spec: lanes.GET.spec },
  { method: "POST", path: "/tenant/fleet/lanes", tag: "Fleet master data", summary: "Add a lane", spec: lanes.POST.spec },
  { method: "GET", path: "/tenant/fleet/lanes/[id]/rate-cards", tag: "Fleet master data", summary: "The rate in force on a lane", spec: rateCards.GET.spec },
  { method: "POST", path: "/tenant/fleet/lanes/[id]/rate-cards", tag: "Fleet master data", summary: "Add a rate card", spec: rateCards.POST.spec },
  { method: "POST", path: "/auth/refresh", tag: "Auth", summary: "Trade a refresh token for a new session (mobile)", spec: refresh.POST.spec },
  { method: "GET", path: "/tenant/devices", tag: "Auth", summary: "Devices signed in as you", spec: tenantDevices.GET.spec },
  { method: "DELETE", path: "/tenant/devices/[id]", tag: "Auth", summary: "Sign a device out", spec: tenantDevice.DELETE.spec },
  { method: "GET", path: "/client/devices", tag: "Client portal", summary: "Devices signed in to this account", spec: clientDevices.GET.spec },
  { method: "DELETE", path: "/client/devices/[id]", tag: "Client portal", summary: "Sign a device out", spec: clientDevice.DELETE.spec },
  { method: "GET", path: "/tenant/kiosks", tag: "Kiosk", summary: "Station kiosks", spec: kiosks.GET.spec },
  { method: "POST", path: "/tenant/kiosks", tag: "Kiosk", summary: "Enrol a shared phone as a kiosk (returns the kiosk key once)", spec: kiosks.POST.spec },
  { method: "DELETE", path: "/tenant/kiosks/[id]", tag: "Kiosk", summary: "Retire a kiosk", spec: kiosk.DELETE.spec },
  { method: "PUT", path: "/tenant/kiosks/[id]/pins", tag: "Kiosk", summary: "Set a staff member's PIN on a kiosk", spec: kioskPins.PUT.spec },
  { method: "GET", path: "/auth/kiosk", tag: "Kiosk", summary: "Who can sign in on this kiosk (x-kiosk-key)", spec: kioskRoster.GET.spec },
  { method: "POST", path: "/auth/kiosk/switch", tag: "Kiosk", summary: "Switch the kiosk to a staff member by PIN (x-kiosk-key)", spec: kioskSwitch.POST.spec },
  { method: "POST", path: "/auth/kiosk/lock", tag: "Kiosk", summary: "Lock the kiosk (x-kiosk-key)", spec: kioskLock.POST.spec },
  { method: "GET", path: "/tenant/imports/[entity]/template", tag: "Onboarding", summary: "CSV template for an import (stations, tanks, transporters, trucks, drivers)", spec: importTemplate.GET.spec },
  { method: "POST", path: "/tenant/imports/[entity]/preview", tag: "Onboarding", summary: "Preview an import: what each row would do, with errors", spec: importPreview.POST.spec },
  { method: "POST", path: "/tenant/imports/[entity]", tag: "Onboarding", summary: "Apply an import (all rows or none; idempotent)", spec: importApply.POST.spec },
  { method: "GET", path: "/tenant/onboarding", tag: "Onboarding", summary: "Go-live checklist", spec: onboarding.GET.spec },
  { method: "POST", path: "/tenant/onboarding", tag: "Onboarding", summary: "Skip or resume a checklist step", spec: onboarding.POST.spec },
  { method: "POST", path: "/tenant/sync/commands", tag: "Offline sync", summary: "Send queued offline commands (per-command result; resends return the stored result)", spec: syncCommands.POST.spec },
  { method: "GET", path: "/tenant/sync/changes", tag: "Offline sync", summary: "Station snapshot, or what changed since a cursor (paged)", spec: syncChanges.GET.spec },
  { method: "GET", path: "/platform/comms-templates", tag: "Console", summary: "List message templates and what is live per language", spec: commsTemplates.GET.spec },
  { method: "POST", path: "/platform/comms-templates", tag: "Console", summary: "Add a message template", spec: commsTemplates.POST.spec },
  { method: "GET", path: "/platform/comms-templates/[id]", tag: "Console", summary: "A message template with its versions", spec: commsTemplate.GET.spec },
  { method: "PATCH", path: "/platform/comms-templates/[id]", tag: "Console", summary: "Rename a template or change its variables", spec: commsTemplate.PATCH.spec },
  { method: "PUT", path: "/platform/comms-templates/[id]/draft", tag: "Console", summary: "Save the draft for a language (returns the lint)", spec: commsDraft.PUT.spec },
  { method: "POST", path: "/platform/comms-templates/[id]/preview", tag: "Console", summary: "Lint and preview unsaved words with sample values", spec: commsPreview.POST.spec },
  { method: "POST", path: "/platform/comms-templates/[id]/versions/[versionId]/publish", tag: "Console", summary: "Publish a version", spec: commsPublish.POST.spec },
  { method: "POST", path: "/platform/comms-templates/[id]/rollback", tag: "Console", summary: "Go back to the previously live version", spec: commsRollback.POST.spec },
  { method: "POST", path: "/platform/comms-templates/[id]/unpublish", tag: "Console", summary: "Stop using the template in a language", spec: commsUnpublish.POST.spec },
  { method: "GET", path: "/platform/backups", tag: "Console", summary: "Newest database backup, restore-drill log and whether a drill is due", spec: backups.GET.spec },
  { method: "POST", path: "/platform/backups/drills", tag: "Console", summary: "Record a restore drill (RTO computed from the times)", spec: backupDrills.POST.spec },
  { method: "GET", path: "/tenant/parties", tag: "Counterparties", summary: "Counterparties with their roles", spec: parties.GET.spec },
  { method: "GET", path: "/tenant/parties/[id]", tag: "Counterparties", summary: "A counterparty, its linked records and its balances from the ledger", spec: party.GET.spec },
  { method: "PATCH", path: "/tenant/parties/[id]", tag: "Counterparties", summary: "Correct a counterparty (name, TIN, RC number, contacts)", spec: party.PATCH.spec },
  { method: "GET", path: "/tenant/parties/duplicates", tag: "Counterparties", summary: "Suggested duplicates, best first", spec: partyDuplicates.GET.spec },
  { method: "POST", path: "/tenant/parties/duplicates/dismiss", tag: "Counterparties", summary: "Mark a suggested pair as different businesses", spec: partyDismiss.POST.spec },
  { method: "POST", path: "/tenant/parties/merge", tag: "Counterparties", summary: "Merge two counterparties (roles move; no money moves)", spec: partyMerge.POST.spec },
  { method: "POST", path: "/tenant/parties/backfill", tag: "Counterparties", summary: "Create counterparties for legacy customers, clients, organizations, suppliers and transporters (dry run by default)", spec: partyBackfill.POST.spec },
  { method: "GET", path: "/platform/broadcasts", tag: "Console", summary: "List broadcasts with sent and failed totals", spec: broadcasts.GET.spec },
  { method: "POST", path: "/platform/broadcasts", tag: "Console", summary: "Start a broadcast as a draft", spec: broadcasts.POST.spec },
  { method: "GET", path: "/platform/broadcasts/[id]", tag: "Console", summary: "A broadcast with delivery stats per channel", spec: broadcast.GET.spec },
  { method: "PATCH", path: "/platform/broadcasts/[id]", tag: "Console", summary: "Change a draft broadcast", spec: broadcast.PATCH.spec },
  { method: "POST", path: "/platform/broadcasts/[id]/preview", tag: "Console", summary: "Dry run: reach per channel and the words with sample values", spec: broadcastPreview.POST.spec },
  { method: "POST", path: "/platform/broadcasts/[id]/test", tag: "Console", summary: "Send a broadcast once to a staff e-mail or phone", spec: broadcastTest.POST.spec },
  { method: "POST", path: "/platform/broadcasts/[id]/schedule", tag: "Console", summary: "Schedule a draft broadcast (step-up required)", spec: broadcastSchedule.POST.spec },
  { method: "POST", path: "/platform/broadcasts/[id]/cancel", tag: "Console", summary: "Cancel a broadcast; what was sent stays sent", spec: broadcastCancel.POST.spec },
  { method: "POST", path: "/platform/broadcasts/[id]/duplicate", tag: "Console", summary: "Copy a broadcast into a new draft", spec: broadcastDuplicate.POST.spec },
  { method: "POST", path: "/platform/billing/tenants/[tenantId]/credit", tag: "Console", summary: "Add or remove workspace credit (signed kobo; note audited)", spec: billingCredit.POST.spec },
  { method: "POST", path: "/platform/billing/tenants/[tenantId]/extend", tag: "Console", summary: "Extend a trial or paid period by N days (reason audited)", spec: billingExtend.POST.spec },
  { method: "POST", path: "/platform/billing/tenants/[tenantId]/gift", tag: "Console", summary: "Gift months of a plan at no charge (reason audited)", spec: billingGift.POST.spec },
  { method: "POST", path: "/platform/billing/tenants/[tenantId]/trial", tag: "Console", summary: "Start a fresh trial (never for a paying workspace)", spec: billingTrial.POST.spec },
  { method: "POST", path: "/platform/billing/invoices/[id]/void", tag: "Console", summary: "Void an unpaid invoice (reason audited)", spec: invoiceVoid.POST.spec },
  { method: "POST", path: "/platform/billing/invoices/[id]/resend", tag: "Console", summary: "E-mail an unpaid invoice to the workspace owners again", spec: invoiceResend.POST.spec },
  { method: "GET", path: "/tenant/periods/[period]", tag: "Finance", summary: "A month's close state and checklist", spec: period.GET.spec },
  { method: "POST", path: "/tenant/periods/[period]", tag: "Finance", summary: "Start, cancel, finish or reopen a month's close", spec: period.POST.spec },
  { method: "POST", path: "/tenant/tickets/[id]/resolve", tag: "Station", summary: "Approve, reject or resolve a ticket, with a remark", spec: ticketResolve.POST.spec },
  { method: "PATCH", path: "/tenant/users/[id]/approval-limit", tag: "Auth", summary: "Set how much a user may approve (owner only)", spec: approvalLimit.PATCH.spec },
  { method: "GET", path: "/tenant/users/me/notification-preferences", tag: "Auth", summary: "Your notification preferences", spec: notificationPrefs.GET.spec },
  { method: "PUT", path: "/tenant/users/me/notification-preferences", tag: "Auth", summary: "Save your notification preferences", spec: notificationPrefs.PUT.spec },
  { method: "GET", path: "/tenant/entitlements", tag: "Workspace", summary: "What the workspace may do: modules, plan limits with usage, features, switches, billing access", spec: entitlements.GET.spec },
  { method: "GET", path: "/tenant/workspace/exports", tag: "Workspace", summary: "Recent workspace exports (owner)", spec: workspaceExports.GET.spec },
  { method: "POST", path: "/tenant/workspace/exports", tag: "Workspace", summary: "Ask for a full workspace export; a download link is e-mailed when ready (owner)", spec: workspaceExports.POST.spec },
  { method: "GET", path: "/tenant/workspace/exports/[id]/download", tag: "Workspace", summary: "Download an export (signed link from the e-mail, or the signed-in owner)", spec: workspaceExportDownload.GET.spec },
  { method: "POST", path: "/tenant/workspace/delete", tag: "Workspace", summary: "Delete the workspace: password and typed address; closes now, deleted after the cooling-off (owner)", spec: workspaceDelete.POST.spec },
  { method: "GET", path: "/auth/register/plans", tag: "Auth", summary: "Sign-up wizard: plans on sale and the one suggested for the given modules, stations and trucks", spec: registerPlans.GET.spec },
  { method: "GET", path: "/auth/register/slug", tag: "Auth", summary: "Sign-up wizard: is a workspace address free (with alternatives when it is not)", spec: registerSlug.GET.spec },
  { method: "GET", path: "/tenant/ageing", tag: "Finance", summary: "Receivables and payables by counterparty and age (read model)", spec: ageing.GET.spec },
  { method: "POST", path: "/tenant/ageing", tag: "Finance", summary: "Work the ageing out again now", spec: ageing.POST.spec },
  { method: "GET", path: "/tenant/ledger/fee-variance", tag: "Finance", summary: "Transporter fees recomputed against their records and payments, with the sign-off status", spec: feeVariance.GET.spec },
  { method: "POST", path: "/tenant/ledger/fee-variance", tag: "Finance", summary: "Sign off the fee variance report as reviewed (needed before opening balances)", spec: feeVariance.POST.spec },
  { method: "GET", path: "/tenant/fleet/rate-suggestion", tag: "Fleet master data", summary: "The lane and rate card dispatch should pre-fill for a trip", spec: rateSuggestion.GET.spec },
  { method: "GET", path: "/tenant/ledger/pnl", tag: "Finance", summary: "Profit and loss from the books for a month (by station, trip or consolidated) with the months before", spec: ledgerPnl.GET.spec },
  { method: "GET", path: "/tenant/ledger/pnl/lines", tag: "Finance", summary: "The journal lines behind a profit and loss figure", spec: ledgerPnlLines.GET.spec },
  { method: "GET", path: "/tenant/ledger/owner-drawings", tag: "Finance", summary: "Owner drawings (owner only)", spec: ownerDrawings.GET.spec },
  { method: "POST", path: "/tenant/ledger/owner-drawings", tag: "Finance", summary: "Record an owner drawing (its own journal type, not an expense)", spec: ownerDrawings.POST.spec },
  { method: "POST", path: "/tenant/ledger/owner-drawings/[id]/void", tag: "Finance", summary: "Void an owner drawing (reversing journal, reason required)", spec: ownerDrawingVoid.POST.spec },
  { method: "POST", path: "/tenant/expenses/[id]/void", tag: "Finance", summary: "Void an approved station expense (reverses its payment and journal)", spec: expenseVoid.POST.spec },
  { method: "POST", path: "/tenant/fleet/expenses/[expenseId]/void", tag: "Finance", summary: "Void an approved fleet expense (reverses its payment and journal)", spec: fleetExpenseVoid.POST.spec },
  { method: "POST", path: "/tenant/waybills/[id]/arrival-photos", tag: "Receipts", summary: "Add an arrival photo to a receipt (private storage, multipart file)", spec: arrivalPhotos.POST.spec },
  { method: "GET", path: "/tenant/waybills/[id]/arrival-photos", tag: "Receipts", summary: "Open an arrival photo (redirect to a short-lived private link)", spec: arrivalPhotos.GET.spec },
  { method: "GET", path: "/tenant/stations/[id]/days/[dayId]/tank-sheet", tag: "Station", summary: "A station day's tank sheet: readings, opening, receipts, closing, book and variance per tank", spec: dayTankSheet.GET.spec },
  { method: "GET", path: "/tenant/sessions", tag: "Auth", summary: "Where you are signed in (browsers and app installs)", spec: tenantSessions.GET.spec },
  { method: "DELETE", path: "/tenant/sessions", tag: "Auth", summary: "Sign out everywhere else", spec: tenantSessions.DELETE.spec },
  { method: "DELETE", path: "/tenant/sessions/[id]", tag: "Auth", summary: "Sign one session out (an app install ends the whole device)", spec: tenantSession.DELETE.spec },
  { method: "GET", path: "/client/sessions", tag: "Client portal", summary: "Where this account is signed in", spec: clientSessions.GET.spec },
  { method: "DELETE", path: "/client/sessions", tag: "Client portal", summary: "Sign out everywhere else", spec: clientSessions.DELETE.spec },
  { method: "DELETE", path: "/client/sessions/[id]", tag: "Client portal", summary: "Sign one session out", spec: clientSession.DELETE.spec },
  { method: "GET", path: "/tenant/kiosks/[id]", tag: "Kiosk", summary: "A kiosk: who has a PIN, who is locked out, who could get one", spec: kiosk.GET.spec },
  { method: "DELETE", path: "/tenant/kiosks/[id]/pins", tag: "Kiosk", summary: "Take a staff member's PIN off a kiosk", spec: kioskPins.DELETE.spec },
  { method: "POST", path: "/auth/kiosk/device", tag: "Kiosk", summary: "The kiosk reports its push token and app version (x-kiosk-key)", spec: kioskDevice.POST.spec },
  { method: "GET", path: "/platform/reserved-slugs", tag: "Console", summary: "Workspace addresses blocked from sign-up and the console", spec: reservedSlugs.GET.spec },
  { method: "POST", path: "/platform/reserved-slugs", tag: "Console", summary: "Block a workspace address (reason audited)", spec: reservedSlugs.POST.spec },
  { method: "DELETE", path: "/platform/reserved-slugs/[slug]", tag: "Console", summary: "Release a blocked workspace address", spec: reservedSlug.DELETE.spec },
  { method: "GET", path: "/tenant/fleet/trucks/export", tag: "Fleet master data", summary: "Every truck matching the table's search, filter and sort, as a streamed CSV (audited)", spec: trucksExport.GET.spec },
  { method: "GET", path: "/tenant/legal", tag: "Workspace", summary: "Legal documents in force (terms, privacy, DPA) and whether the workspace accepted them", spec: legalStatus.GET.spec },
  { method: "POST", path: "/tenant/legal/accept", tag: "Workspace", summary: "Accept a legal document version for the workspace (owner)", spec: legalAccept.POST.spec },
  { method: "GET", path: "/platform/sessions", tag: "Console", summary: "Live console staff sessions (who, where from, last seen)", spec: staffSessions.GET.spec },
  { method: "POST", path: "/platform/sessions/revoke", tag: "Console", summary: "Sign a staff session out (fresh two-step check)", spec: staffSessionRevoke.POST.spec },
  { method: "POST", path: "/platform/operations/outbox/retry-failed", tag: "Console", summary: "Retry every failed background queue item (optionally of one type) now (step-up)", spec: outboxRetryFailed.POST.spec },
  { method: "GET", path: "/platform/security/sign-ins", tag: "Console", summary: "Failed sign-ins, accounts locked out now and live console staff sessions", spec: securitySignIns.GET.spec },
  { method: "GET", path: "/platform/billing/settlements", tag: "Console", summary: "Yusr settlement statements with fees, net and how many lines reconciled", spec: billingSettlements.GET.spec },
  { method: "GET", path: "/platform/billing/settlements/[id]", tag: "Console", summary: "One settlement statement line by line, matched to payments, invoices and workspaces", spec: billingSettlement.GET.spec },
  { method: "POST", path: "/platform/billing/settlements/[id]/review", tag: "Console", summary: "Mark a settlement that did not reconcile as reviewed (note audited)", spec: billingSettlementReview.POST.spec },
  { method: "GET", path: "/platform/ai-ops", tag: "Console", summary: "AI usage and cost per workspace, feature, model and day, with plan credits and pause state", spec: aiOps.GET.spec },
  { method: "GET", path: "/tenant/support/tickets", tag: "Workspace", summary: "Support requests from this workspace (owners see all, others their own)", spec: tenantSupportTickets.GET.spec },
  { method: "POST", path: "/tenant/support/tickets", tag: "Workspace", summary: "Ask OpsTrack support for help", spec: tenantSupportTickets.POST.spec },
  { method: "GET", path: "/tenant/support/tickets/[id]", tag: "Workspace", summary: "A support request and its conversation", spec: tenantSupportTicket.GET.spec },
  { method: "POST", path: "/tenant/support/tickets/[id]/messages", tag: "Workspace", summary: "Answer support on a request (reopens a resolved one)", spec: tenantSupportReply.POST.spec },
  { method: "POST", path: "/tenant/support/tickets/[id]/rating", tag: "Workspace", summary: "Rate how support handled a resolved request (1-5, once)", spec: tenantSupportRating.POST.spec },
  { method: "GET", path: "/platform/support/tickets", tag: "Console", summary: "Support inbox with SLA state and filters", spec: supportTickets.GET.spec },
  { method: "POST", path: "/platform/support/tickets", tag: "Console", summary: "Log a support ticket for a call or visit", spec: supportTickets.POST.spec },
  { method: "GET", path: "/platform/support/tickets/[id]", tag: "Console", summary: "A support ticket with every message and internal note", spec: supportTicket.GET.spec },
  { method: "PATCH", path: "/platform/support/tickets/[id]", tag: "Console", summary: "Change a ticket's status, priority (SLA follows), assignee or workspace", spec: supportTicket.PATCH.spec },
  { method: "POST", path: "/platform/support/tickets/[id]/messages", tag: "Console", summary: "Reply on the ticket's channel or add an internal note (macro optional)", spec: supportTicketMessages.POST.spec },
  { method: "GET", path: "/platform/support/macros", tag: "Console", summary: "Support desk canned replies", spec: supportMacros.GET.spec },
  { method: "POST", path: "/platform/support/macros", tag: "Console", summary: "Add a canned reply", spec: supportMacros.POST.spec },
  { method: "PATCH", path: "/platform/support/macros/[id]", tag: "Console", summary: "Change or switch off a canned reply", spec: supportMacro.PATCH.spec },
  { method: "POST", path: "/webhooks/support-email", tag: "Console", summary: "Inbound support e-mail from the mail gateway (shared token)", spec: supportEmailInbound.POST.spec },
  { method: "GET", path: "/platform/tenants/deletions", tag: "Console", summary: "Workspaces waiting for deletion and the deletion job's runs", spec: tenantDeletions.GET.spec },
  { method: "POST", path: "/platform/tenants/[id]/deletion/retry", tag: "Console", summary: "Let the deletion job retry a failed workspace deletion (reason audited)", spec: tenantDeletionRetry.POST.spec },
  { method: "GET", path: "/client/members", tag: "Client portal", summary: "The people on this client account and their roles", spec: clientMembers.GET.spec },
  { method: "POST", path: "/client/members", tag: "Client portal", summary: "Invite someone to the client account (admin, finance or viewer)", spec: clientMembers.POST.spec },
  { method: "PATCH", path: "/client/members/[id]", tag: "Client portal", summary: "Change a member's role or switch their login off or on", spec: clientMember.PATCH.spec },
  { method: "POST", path: "/client/members/[id]/link", tag: "Client portal", summary: "E-mail a member a fresh set-password link", spec: clientMemberLink.POST.spec },
  { method: "GET", path: "/auth/client-invite", tag: "Auth", summary: "Who a client set-password link is for", spec: clientInvite.GET.spec },
  { method: "POST", path: "/auth/client-invite", tag: "Auth", summary: "Set a client member's password from an invite or reset link", spec: clientInvite.POST.spec },
  { method: "GET", path: "/client/statement/export", tag: "Client portal", summary: "The account statement as CSV (finance, admin, owner)", spec: clientStatementExport.GET.spec },
  { method: "GET", path: "/tenant/clients/offline-allowances", tag: "Commercial", summary: "Signed per-vehicle offline allowances for a station device to cache (prepaid clients)", spec: offlineAllowances.GET.spec },
  { method: "GET", path: "/tenant/stations/[id]/prices/margin-impact", tag: "Station", summary: "Price periods with litres, margin per litre and change against the previous price, plus simulator inputs", spec: priceMarginImpact.GET.spec },
  { method: "GET", path: "/tenant/users/role-drift", tag: "Workspace", summary: "Users whose permissions differ from the role template they were given (ID-007)", spec: roleDrift.GET.spec },
  { method: "POST", path: "/tenant/users/[id]/reapply-role", tag: "Workspace", summary: "Re-apply a user's recorded role template in one module, if the shown difference still holds", spec: reapplyRole.POST.spec },
  { method: "POST", path: "/platform/impersonations/[id]/open", tag: "Console", summary: "Open the workspace for your own active support session (single-use hand-off link)", spec: impersonationOpen.POST.spec },
  { method: "DELETE", path: "/tenant/support-session", tag: "Auth", summary: "End the OpsTrack support session this browser is in and sign it out", spec: supportSession.DELETE.spec },
  { method: "POST", path: "/tenant/finance/bank-statements", tag: "Finance", summary: "Import a bank statement (CSV) into an account's reconciliation", spec: bankStatements.POST.spec },
  { method: "GET", path: "/tenant/finance/bank-reconciliation", tag: "Finance", summary: "An account's statement lines with match suggestions, totals and recent imports", spec: bankReconciliation.GET.spec },
  { method: "POST", path: "/tenant/finance/bank-reconciliation/lines/[id]", tag: "Finance", summary: "Match, explain, set aside or unmatch a statement line", spec: bankReconLine.POST.spec },
  { method: "POST", path: "/tenant/finance/bank-reconciliation/auto", tag: "Finance", summary: "Apply every confident, unambiguous match on an account", spec: bankReconAuto.POST.spec },
  { method: "GET", path: "/tenant/pos-terminals", tag: "Finance", summary: "The POS terminal register", spec: posTerminals.GET.spec },
  { method: "POST", path: "/tenant/pos-terminals", tag: "Finance", summary: "Register a POS terminal (station and settlement account)", spec: posTerminals.POST.spec },
  { method: "PATCH", path: "/tenant/pos-terminals/[id]", tag: "Finance", summary: "Change a POS terminal or take it out of use", spec: posTerminal.PATCH.spec },
  { method: "GET", path: "/tenant/pos-terminals/settlements", tag: "Finance", summary: "POS takings per station and day against what reached the bank", spec: posSettlements.GET.spec },
  { method: "POST", path: "/tenant/clients/[id]/payment-code", tag: "Commercial", summary: "The client's bank transfer code (create, or issue a new one)", spec: clientPaymentCode.POST.spec },
  { method: "GET", path: "/tenant/finance/exports", tag: "Finance", summary: "Journal, trial balance or chart of accounts for a month as CSV or XLSX (audited)", spec: accountingExports.GET.spec },
  { method: "GET", path: "/tenant/finance/account-mapping", tag: "Finance", summary: "Ledger accounts with the accountant's own codes", spec: accountMapping.GET.spec },
  { method: "PATCH", path: "/tenant/finance/account-mapping", tag: "Finance", summary: "Save the accountant's codes for ledger accounts (owner)", spec: accountMapping.PATCH.spec },
  { method: "GET", path: "/tenant/fleet/exposure", tag: "Fleet", summary: "Depot stock and exposure: paid or ordered but not lifted (aged), supplier credit notes, stock in transit, ledger balances", spec: fleetExposure.GET.spec },
  { method: "GET", path: "/tenant/fleet/lane-analytics", tag: "Fleet", summary: "Transit, waiting, turnaround, demurrage and loss per lane, truck, transporter and driver", spec: fleetLaneAnalytics.GET.spec },
  { method: "PATCH", path: "/tenant/fleet/lanes/[id]", tag: "Fleet master data", summary: "Set a lane's normal transit time and demurrage terms (audited)", spec: fleetLaneTerms.PATCH.spec },
  { method: "GET", path: "/tenant/fleet/transports/[id]/cash", tag: "Fleet", summary: "A trip's driver advances, expenses, balance and settlement", spec: tripCashLines.GET.spec },
  { method: "POST", path: "/tenant/fleet/transports/[id]/cash", tag: "Fleet", summary: "Record a driver advance or an expense with its receipt", spec: tripCashLines.POST.spec },
  { method: "PATCH", path: "/tenant/fleet/transports/[id]/cash/[lineId]", tag: "Fleet", summary: "Void a driver cash line (reason kept)", spec: tripCashLine.PATCH.spec },
  { method: "POST", path: "/tenant/fleet/transports/[id]/cash/settlement", tag: "Fleet", summary: "Settle the driver's cash on a finished trip", spec: tripCashSettlement.POST.spec },
  { method: "DELETE", path: "/tenant/fleet/transports/[id]/cash/settlement", tag: "Fleet", summary: "Reopen a settled trip's driver cash", spec: tripCashSettlement.DELETE.spec },
  { method: "GET", path: "/tenant/fleet/transports/[id]/driver-link", tag: "Fleet", summary: "A trip's live driver link, check-ins and proofs of delivery", spec: tripDriverLink.GET.spec },
  { method: "POST", path: "/tenant/fleet/transports/[id]/driver-link", tag: "Fleet", summary: "Make a new driver trip link and send it on WhatsApp when possible", spec: tripDriverLink.POST.spec },
  { method: "DELETE", path: "/tenant/fleet/transports/[id]/driver-link", tag: "Fleet", summary: "Stop every driver link for a trip", spec: tripDriverLink.DELETE.spec },
  { method: "GET", path: "/tenant/driver-trip/[token]", tag: "Driver", summary: "The driver's trip card (signed trip link, no account)", spec: driverTripCard.GET.spec },
  { method: "POST", path: "/tenant/driver-trip/[token]/check-ins", tag: "Driver", summary: "Driver check-in with location (at depot, loaded, departed, arrived); safe to resend", spec: driverTripCheckIns.POST.spec },
  { method: "POST", path: "/tenant/driver-trip/[token]/pod", tag: "Driver", summary: "Driver proof of delivery (receiver, litres, signature); receiver gets a WhatsApp copy", spec: driverTripPod.POST.spec },
  { method: "GET", path: "/tenant/stock-transfers", tag: "Receipts", summary: "Inter-station transfers (optionally one station's) and the stations and tanks for the forms", spec: stockTransfers.GET.spec },
  { method: "POST", path: "/tenant/stock-transfers", tag: "Receipts", summary: "Send product from a tank to another station (in transit; the source book goes down)", spec: stockTransfers.POST.spec },
  { method: "POST", path: "/tenant/stock-transfers/[id]", tag: "Receipts", summary: "Receive a transfer (variance vs sent; beyond tolerance raises an exception) or cancel it in transit", spec: stockTransfer.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/handovers", tag: "Station", summary: "Shift handovers: expected cash in the tills, who can take over, open exceptions, history", spec: stationHandovers.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/handovers", tag: "Station", summary: "Hand the station over to the next supervisor (cash counted and open issues)", spec: stationHandovers.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/handovers/[handoverId]", tag: "Station", summary: "Accept, dispute or cancel a pending shift handover", spec: stationHandover.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/litre-tests", tag: "Station", summary: "Litre tests per nozzle: latest result, next due, and the test log", spec: litreTests.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/litre-tests", tag: "Station", summary: "Record a litre test or calibration on a nozzle (a failure raises an equipment fault)", spec: litreTests.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/compliance-pack", tag: "Station", summary: "Compliance pack for a period: litre tests, strapping charts, approved prices (format=csv for the test log)", spec: compliancePack.GET.spec },
  { method: "GET", path: "/tenant/forecasts", tag: "Station", summary: "Days of cover and reorder suggestion per tank, with the basis of each figure", spec: tankForecasts.GET.spec },
  { method: "POST", path: "/tenant/forecasts", tag: "Station", summary: "Work the tank forecasts out again now", spec: tankForecasts.POST.spec },
  { method: "GET", path: "/tenant/notifications/stream", tag: "Workspace", summary: "Live unread inbox count (Server-Sent Events, `count` events)", spec: inboxStream.GET.spec },
  { method: "POST", path: "/tenant/action-links", tag: "Finance", summary: "Approve or reject an expense from a notification link (single use; password for large amounts)", spec: actionLinks.POST.spec },
  { method: "POST", path: "/webhooks/sms", tag: "Workspace", summary: "SMS delivery reports from the SMS provider (shared token)", spec: smsWebhook.POST.spec },
  { method: "GET", path: "/platform/tenant-health", tag: "Console", summary: "Health and usage of every live workspace (score, last activity, days on time, errors, AI spend)", spec: tenantHealthTable.GET.spec },
  { method: "GET", path: "/platform/tenant-health/export", tag: "Console", summary: "The tenant health table as CSV (audited)", spec: tenantHealthExport.GET.spec },
  { method: "GET", path: "/tenant/stations/scorecards", tag: "Station", summary: "Attendant scorecards for a period: short/over, clean-shift rate, share of shortages, litres per hour, with reasons", spec: attendantScorecards.GET.spec },
  { method: "GET", path: "/tenant/search", tag: "Workspace", summary: "Search records the person may open (plates, waybills, orders, invoices, clients…) and quick actions", spec: entitySearch.GET.spec },
  { method: "GET", path: "/tenant/documents/[kind]/[id]", tag: "Workspace", summary: "A document as a server PDF with a QR verification code (invoice, receipt, waybill, statement)", spec: documentPdf.GET.spec },
  { method: "POST", path: "/tenant/documents/[kind]/[id]/share", tag: "Workspace", summary: "A signed, expiring share link for a document; optionally sent by e-mail or WhatsApp (audited)", spec: documentShare.POST.spec },
  { method: "GET", path: "/tenant/documents/shared/[token]", tag: "Workspace", summary: "Download a shared document from its signed link (no sign-in)", spec: documentShared.GET.spec },
  { method: "GET", path: "/tenant/webhooks", tag: "Workspace", summary: "Outbound webhook endpoints and the events they can subscribe to (owner only)", spec: outWebhooks.GET.spec },
  { method: "POST", path: "/tenant/webhooks", tag: "Workspace", summary: "Register an outbound webhook endpoint; the signing secret is returned once", spec: outWebhooks.POST.spec },
  { method: "PATCH", path: "/tenant/webhooks/[id]", tag: "Workspace", summary: "Change a webhook endpoint (URL, events, description) or pause / resume it", spec: outWebhook.PATCH.spec },
  { method: "DELETE", path: "/tenant/webhooks/[id]", tag: "Workspace", summary: "Remove a webhook endpoint and its delivery log", spec: outWebhook.DELETE.spec },
  { method: "POST", path: "/tenant/webhooks/[id]/rotate-secret", tag: "Workspace", summary: "New signing secret (returned once); the old one keeps signing for 24 hours", spec: outWebhookRotate.POST.spec },
  { method: "POST", path: "/tenant/webhooks/[id]/test", tag: "Workspace", summary: "Send a signed webhook.test event now and return the receiver answer", spec: outWebhookTest.POST.spec },
  { method: "GET", path: "/tenant/webhooks/deliveries", tag: "Workspace", summary: "Webhook delivery log, newest first (filter by endpoint, status, event type)", spec: outWebhookDeliveries.GET.spec },
  { method: "GET", path: "/tenant/webhooks/deliveries/[id]", tag: "Workspace", summary: "One webhook delivery with its body and every attempt", spec: outWebhookDelivery.GET.spec },
  { method: "POST", path: "/tenant/webhooks/deliveries/[id]/replay", tag: "Workspace", summary: "Send a delivered or failed webhook again (same event id, fresh signature)", spec: outWebhookReplay.POST.spec },
  { method: "GET", path: "/platform/webhooks", tag: "Console", summary: "Console webhook endpoints (platform events)", spec: consoleWebhooks.GET.spec },
  { method: "POST", path: "/platform/webhooks", tag: "Console", summary: "Register a console webhook endpoint (step-up; secret returned once)", spec: consoleWebhooks.POST.spec },
  { method: "PATCH", path: "/platform/webhooks/[id]", tag: "Console", summary: "Change or pause / resume a console webhook endpoint (step-up for a new URL)", spec: consoleWebhook.PATCH.spec },
  { method: "DELETE", path: "/platform/webhooks/[id]", tag: "Console", summary: "Remove a console webhook endpoint", spec: consoleWebhook.DELETE.spec },
  { method: "POST", path: "/platform/webhooks/[id]/rotate-secret", tag: "Console", summary: "New signing secret for a console endpoint (step-up; returned once)", spec: consoleWebhookRotate.POST.spec },
  { method: "POST", path: "/platform/webhooks/[id]/test", tag: "Console", summary: "Send a signed webhook.test event to a console endpoint", spec: consoleWebhookTest.POST.spec },
  { method: "GET", path: "/platform/webhooks/deliveries", tag: "Console", summary: "Console webhook delivery log", spec: consoleWebhookDeliveries.GET.spec },
  { method: "GET", path: "/platform/webhooks/deliveries/[id]", tag: "Console", summary: "One console webhook delivery with every attempt", spec: consoleWebhookDelivery.GET.spec },
  { method: "POST", path: "/platform/webhooks/deliveries/[id]/replay", tag: "Console", summary: "Send a console webhook delivery again", spec: consoleWebhookReplay.POST.spec },
  { method: "GET", path: "/tenant/finance/tax/settings", tag: "Finance", summary: "The workspace's TIN, VAT number and NRS e-invoice switch", spec: taxSettings.GET.spec },
  { method: "PATCH", path: "/tenant/finance/tax/settings", tag: "Finance", summary: "Change the TIN, VAT number or e-invoice switch (owner)", spec: taxSettings.PATCH.spec },
  { method: "GET", path: "/tenant/finance/tax/rules", tag: "Finance", summary: "VAT and WHT rules per product or service (filter by kind, side, in force today)", spec: taxRules.GET.spec },
  { method: "POST", path: "/tenant/finance/tax/rules", tag: "Finance", summary: "Add a VAT or WHT rate from a date (ends the open rate for the same item; owner)", spec: taxRules.POST.spec },
  { method: "PATCH", path: "/tenant/finance/tax/rules/[id]", tag: "Finance", summary: "Switch a tax rule off or on (owner)", spec: taxRule.PATCH.spec },
  { method: "GET", path: "/tenant/finance/tax/report", tag: "Finance", summary: "Tax report for a month: VAT charged, WHT withheld by clients and from suppliers (csv or xlsx)", spec: taxReport.GET.spec },
  { method: "POST", path: "/tenant/clients/invoices/[id]/e-invoice", tag: "Finance", summary: "Send an issued invoice to NRS for its IRN and QR, or retry a failed submission", spec: invoiceEInvoice.POST.spec },
  { method: "POST", path: "/partner/login", tag: "Transporter portal", summary: "Transporter portal sign-in (sets the transporter session cookie)", spec: partnerLogin.POST.spec },
  { method: "POST", path: "/partner/logout", tag: "Transporter portal", summary: "Sign out of the transporter portal", spec: partnerLogout.POST.spec },
  { method: "GET", path: "/partner/accept-invite", tag: "Transporter portal", summary: "Who a transporter portal set-password link is for", spec: partnerAcceptInvite.GET.spec },
  { method: "POST", path: "/partner/accept-invite", tag: "Transporter portal", summary: "Set the password from a transporter portal invite or reset link", spec: partnerAcceptInvite.POST.spec },
  { method: "GET", path: "/partner/overview", tag: "Transporter portal", summary: "Offers waiting, trips on the road, settlements to check, balance and blocked trucks", spec: partnerOverview.GET.spec },
  { method: "GET", path: "/partner/fleet", tag: "Transporter portal", summary: "The transporter's trucks and drivers with document status", spec: partnerFleet.GET.spec },
  { method: "GET", path: "/partner/trips", tag: "Transporter portal", summary: "The transporter's trips (status filter, 25 a page)", spec: partnerTrips.GET.spec },
  { method: "GET", path: "/partner/settlements", tag: "Transporter portal", summary: "The transporter's trip settlements with fee and deduction lines", spec: partnerSettlements.GET.spec },
  { method: "POST", path: "/partner/settlements/[id]/dispute", tag: "Transporter portal", summary: "Dispute a settlement waiting for approval, or an approved one (Q20)", spec: partnerSettlementDispute.POST.spec },
  { method: "GET", path: "/partner/statement", tag: "Transporter portal", summary: "The transporter's monthly statement and today's balance", spec: partnerStatement.GET.spec },
  { method: "GET", path: "/partner/offers", tag: "Transporter portal", summary: "Trip offers waiting for an answer and those answered in 30 days", spec: partnerOffers.GET.spec },
  { method: "POST", path: "/partner/offers/[id]/accept", tag: "Transporter portal", summary: "Accept a trip offer with a truck and driver (creates the trip through the dispatch checks)", spec: partnerOfferAccept.POST.spec },
  { method: "POST", path: "/partner/offers/[id]/decline", tag: "Transporter portal", summary: "Decline a trip offer", spec: partnerOfferDecline.POST.spec },
  { method: "GET", path: "/partner/members", tag: "Transporter portal", summary: "The transporter's portal logins", spec: partnerMembers.GET.spec },
  { method: "POST", path: "/partner/members", tag: "Transporter portal", summary: "A portal admin invites a colleague", spec: partnerMembers.POST.spec },
  { method: "PATCH", path: "/partner/members/[id]", tag: "Transporter portal", summary: "Change a colleague's role or switch their login on or off", spec: partnerMember.PATCH.spec },
  { method: "POST", path: "/partner/members/[id]/link", tag: "Transporter portal", summary: "Send a colleague a fresh set-password link", spec: partnerMemberLink.POST.spec },
  { method: "GET", path: "/tenant/fleet/transporters/[id]/portal-members", tag: "Fleet", summary: "A transporter's portal logins", spec: transporterPortalMembers.GET.spec },
  { method: "POST", path: "/tenant/fleet/transporters/[id]/portal-members", tag: "Fleet", summary: "Give someone at a transporter a portal login (e-mailed set-password link)", spec: transporterPortalMembers.POST.spec },
  { method: "PATCH", path: "/tenant/fleet/transporters/[id]/portal-members/[memberId]", tag: "Fleet", summary: "Change a transporter portal login's role or switch it on or off", spec: transporterPortalMember.PATCH.spec },
  { method: "POST", path: "/tenant/fleet/transporters/[id]/portal-members/[memberId]/link", tag: "Fleet", summary: "Send a transporter portal login a fresh set-password link", spec: transporterPortalMemberLink.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/generators", tag: "Station", summary: "A station's generators, what is running now, this month so far and the recent power log", spec: stationGenerators.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/generators", tag: "Station", summary: "Add a generator to a station (optionally with its hour meter today)", spec: stationGenerators.POST.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/generators/[generatorId]", tag: "Station", summary: "Rename a generator, set its expected burn, or retire / reactivate it", spec: stationGenerator.PATCH.spec },
  { method: "POST", path: "/tenant/stations/[id]/generator-logs", tag: "Station", summary: "Log a generator run (start now or a finished run), a refuel or an hour-meter reading", spec: generatorLogs.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/generator-logs/[logId]", tag: "Station", summary: "Stop a generator run that is going (closing hour meter optional)", spec: generatorLog.POST.spec },
  { method: "DELETE", path: "/tenant/stations/[id]/generator-logs/[logId]", tag: "Station", summary: "Remove a wrong power-log entry (audited)", spec: generatorLog.DELETE.spec },
  { method: "GET", path: "/tenant/generators/report", tag: "Station", summary: "Monthly power report: hours, outage hours, fuel, litres per hour, power cost per litre sold (format=csv)", spec: generatorReport.GET.spec },
  { method: "GET", path: "/platform/operations", tag: "Console", summary: "Operations overview: queue health, scheduled jobs, webhook log (webhooks=failed|waiting|processed), switches", spec: conOperations.GET.spec },
  { method: "GET", path: "/platform/audit-log", tag: "Console", summary: "Platform audit log filtered by actor, workspace, action and date (cursor paged)", spec: conAuditLog.GET.spec },
  { method: "GET", path: "/platform/audit-log/export", tag: "Console", summary: "The filtered audit log as CSV (the export is audited)", spec: conAuditExport.GET.spec },
  { method: "GET", path: "/platform/billing/invoices/[id]", tag: "Console", summary: "One platform invoice with its lines and Yusr payment attempts", spec: conInvoice.GET.spec },
  { method: "GET", path: "/platform/billing/invoices", tag: "Console", summary: "Platform invoices across workspaces (search by number or workspace)", spec: conInvoices.GET.spec },
  { method: "GET", path: "/platform/billing/payments", tag: "Console", summary: "Yusr payment attempts across workspaces (invoice payments and credit top-ups)", spec: conPayments.GET.spec },
  { method: "GET", path: "/platform/billing/tenants/[tenantId]", tag: "Console", summary: "A workspace's billing detail and coupons", spec: conTenantBilling.GET.spec },
  { method: "POST", path: "/platform/billing/tenants/[tenantId]/coupon", tag: "Console", summary: "Apply a coupon to a workspace (reason audited)", spec: conTenantCoupon.POST.spec },
  { method: "DELETE", path: "/platform/billing/tenants/[tenantId]/coupon", tag: "Console", summary: "Stop the workspace's active coupon (reason audited)", spec: conTenantCoupon.DELETE.spec },
  { method: "POST", path: "/platform/billing/versions/[id]", tag: "Console", summary: "Activate a draft plan price version (archives the active one)", spec: conVersion.POST.spec },
  { method: "POST", path: "/platform/billing/webhooks/[id]/retry", tag: "Console", summary: "Re-run a stored payment provider event that failed", spec: conWebhookRetry.POST.spec },
  { method: "POST", path: "/platform/billing/webhooks/[id]/ack", tag: "Console", summary: "Mark a late, over or reversed payment as reviewed (note required)", spec: conWebhookAck.POST.spec },
  { method: "PATCH", path: "/platform/billing/coupons/[id]", tag: "Console", summary: "Archive or re-activate a coupon", spec: conCoupon.PATCH.spec },
  { method: "GET", path: "/platform/billing/coupons", tag: "Console", summary: "Coupon catalogue", spec: conCoupons.GET.spec },
  { method: "POST", path: "/platform/billing/coupons", tag: "Console", summary: "Create a coupon", spec: conCoupons.POST.spec },
  { method: "PATCH", path: "/platform/billing/addons/[code]", tag: "Console", summary: "Edit an add-on's name, unit price or status", spec: conAddon.PATCH.spec },
  { method: "POST", path: "/platform/billing/outbox/[id]/requeue", tag: "Console", summary: "Retry a dead-lettered outbox event", spec: conOutboxRequeue.POST.spec },
  { method: "PATCH", path: "/platform/billing/plans/[code]", tag: "Console", summary: "Publish or withdraw a plan from the catalogue", spec: conPlan.PATCH.spec },
  { method: "POST", path: "/platform/billing/plans/[code]/versions", tag: "Console", summary: "Set a plan price by creating a new immutable version", spec: conPlanVersions.POST.spec },
  { method: "GET", path: "/platform/billing/policy", tag: "Console", summary: "Billing policy (trial length, grace days, cancel windows)", spec: conBillingPolicy.GET.spec },
  { method: "PATCH", path: "/platform/billing/policy", tag: "Console", summary: "Change the billing policy (audited)", spec: conBillingPolicy.PATCH.spec },
  { method: "GET", path: "/platform/billing", tag: "Console", summary: "Billing overview: metrics, exceptions, catalogue, dead outbox events", spec: conBilling.GET.spec },
  { method: "GET", path: "/platform/approvals", tag: "Console", summary: "Four-eyes requests, newest first", spec: conApprovals.GET.spec },
  { method: "POST", path: "/platform/approvals/[id]", tag: "Console", summary: "Approve, reject or withdraw a four-eyes request (approve needs a fresh second factor)", spec: conApproval.POST.spec },
  { method: "GET", path: "/platform/dsr/[id]", tag: "Console", summary: "One data subject request with its history and record locations", spec: conDsr.GET.spec },
  { method: "PATCH", path: "/platform/dsr/[id]", tag: "Console", summary: "Act on a data subject request (start, verify, complete, reject, assign, note)", spec: conDsr.PATCH.spec },
  { method: "GET", path: "/platform/dsr", tag: "Console", summary: "Data subject requests (export or delete), due 30 days after receipt", spec: conDsrs.GET.spec },
  { method: "POST", path: "/platform/dsr", tag: "Console", summary: "Log a data subject request", spec: conDsrs.POST.spec },
  { method: "POST", path: "/platform/impersonations/[id]/end", tag: "Console", summary: "Stop a support view-as session", spec: conImpersonationEnd.POST.spec },
  { method: "GET", path: "/platform/impersonations", tag: "Console", summary: "Support view-as sessions: who, which workspace, when and why", spec: conImpersonations.GET.spec },
  { method: "POST", path: "/platform/impersonations", tag: "Console", summary: "Start a support view-as session (reason required, 30 minutes at most; owners told)", spec: conImpersonations.POST.spec },
  { method: "PUT", path: "/platform/operations/flags/[key]", tag: "Console", summary: "Set a feature flag, kill switch or maintenance for all, a plan or one workspace (wide changes need step-up)", spec: conFlag.PUT.spec },
  { method: "DELETE", path: "/platform/operations/flags/[key]", tag: "Console", summary: "Clear a flag setting so it falls back to the global value or default", spec: conFlag.DELETE.spec },
  { method: "POST", path: "/platform/operations/jobs/[name]/run", tag: "Console", summary: "Run a scheduled job now", spec: conJobRun.POST.spec },
  { method: "POST", path: "/platform/operations/outbox/[id]/discard", tag: "Console", summary: "Discard a failed queue item (reason required)", spec: conOutboxDiscard.POST.spec },
  { method: "POST", path: "/platform/operations/outbox/[id]/retry", tag: "Console", summary: "Retry a failed queue item now", spec: conOutboxRetry.POST.spec },
  { method: "POST", path: "/platform/operations/webhooks/[id]/replay", tag: "Console", summary: "Replay a stored inbound webhook that failed (audited)", spec: conWebhookReplay.POST.spec },
  { method: "GET", path: "/platform/settings/legal", tag: "Console", summary: "Published versions of the terms, privacy notice and DPA", spec: conLegal.GET.spec },
  { method: "POST", path: "/platform/settings/legal", tag: "Console", summary: "Publish a new legal document version", spec: conLegal.POST.spec },
  { method: "GET", path: "/platform/settings/security", tag: "Console", summary: "Console two-step sign-in policy and IP allowlist", spec: conSecurity.GET.spec },
  { method: "PUT", path: "/platform/settings/security", tag: "Console", summary: "Change console security (owners only, fresh second factor)", spec: conSecurity.PUT.spec },
  { method: "POST", path: "/platform/tenants/[id]/lifecycle", tag: "Console", summary: "Run a workspace lifecycle action (reason required; destructive ones go to four-eyes)", spec: conLifecycle.POST.spec },
  { method: "GET", path: "/platform/tenants/[id]/overview", tag: "Console", summary: "Workspace 360: lifecycle, approvals, billing, usage, health, history", spec: conTenantOverview.GET.spec },
  { method: "PUT", path: "/platform/users/[id]/staff-role", tag: "Console", summary: "Set a staff member's console role (four-eyes when a second approver exists)", spec: conStaffRole.PUT.spec },
  { method: "DELETE", path: "/platform/users/[id]/mfa", tag: "Console", summary: "Reset a staff member's authenticator (signs them out)", spec: conStaffMfa.DELETE.spec },
  { method: "PATCH", path: "/platform/users/[id]/permissions", tag: "Console", summary: "Set a staff member's console permissions (fresh second factor)", spec: conStaffPermissions.PATCH.spec },
  { method: "POST", path: "/platform/users/[id]/apply-role", tag: "Console", summary: "Copy a role template's permissions onto a staff member (not kept in sync)", spec: conStaffApplyRole.POST.spec },
  { method: "GET", path: "/platform/role-templates", tag: "Console", summary: "Console role templates", spec: conRoleTemplates.GET.spec },
  { method: "POST", path: "/platform/role-templates", tag: "Console", summary: "Create a console role template", spec: conRoleTemplates.POST.spec },
  { method: "PATCH", path: "/platform/role-templates/[id]", tag: "Console", summary: "Edit a custom console role template (staff already given it keep their copy)", spec: conRoleTemplate.PATCH.spec },
  { method: "GET", path: "/platform/subscriptions", tag: "Console", summary: "Manually recorded subscriptions (cursor paged, optional tenantId)", spec: conSubscriptions.GET.spec },
  { method: "POST", path: "/platform/subscriptions", tag: "Console", summary: "Record a manual subscription payment for a workspace", spec: conSubscriptions.POST.spec },
  { method: "PATCH", path: "/platform/subscriptions/[id]", tag: "Console", summary: "Revoke a manually recorded subscription", spec: conSubscription.PATCH.spec },
  { method: "GET", path: "/platform/announcements", tag: "Console", summary: "Console list of announcements (live, scheduled, ended, archived)", spec: conAnnouncements.GET.spec },
  { method: "POST", path: "/platform/announcements", tag: "Console", summary: "Create an announcement", spec: conAnnouncements.POST.spec },
  { method: "PATCH", path: "/platform/announcements/[id]", tag: "Console", summary: "Edit, end now or archive an announcement", spec: conAnnouncement.PATCH.spec },
  { method: "GET", path: "/platform/demo-requests", tag: "Console", summary: "Demo requests from the website (cursor paged, optional status)", spec: conDemoRequests.GET.spec },
  { method: "GET", path: "/platform/demo-requests/[id]", tag: "Console", summary: "One demo request", spec: conDemoRequest.GET.spec },
  { method: "PATCH", path: "/platform/demo-requests/[id]", tag: "Console", summary: "Update a demo request's status, notes, assignee or schedule", spec: conDemoRequest.PATCH.spec },
  { method: "GET", path: "/platform/health", tag: "Console", summary: "System health: database, storage, mail, cache, WhatsApp and Yusr (plain booleans, not the envelope)", spec: conHealth.GET.spec },
  { method: "GET", path: "/platform/slugs/check", tag: "Console", summary: "Whether a workspace address (slug) is free", spec: conSlugCheck.GET.spec },
  { method: "POST", path: "/platform/cron/billing", tag: "Console", summary: "Scheduler: daily billing cycle, then send queued notices (bearer cron secret; GET too)", spec: cronBilling.POST.spec },
  { method: "POST", path: "/platform/cron/integrity", tag: "Console", summary: "Scheduler: run the data-integrity checks (bearer cron secret; GET too)", spec: cronIntegrity.POST.spec },
  { method: "POST", path: "/platform/cron/outbox", tag: "Console", summary: "Scheduler: deliver due outbox events and unbind idle kiosks (bearer cron secret; GET too)", spec: cronOutbox.POST.spec },
  { method: "POST", path: "/platform/cron/retention", tag: "Console", summary: "Scheduler: retention purge (bearer cron secret; GET too)", spec: cronRetention.POST.spec },
  { method: "POST", path: "/platform/cron/morning-brief", tag: "Console", summary: "Scheduler: yesterday's morning brief for every workspace (bearer cron secret; GET too)", spec: cronMorningBrief.POST.spec },
  { method: "GET", path: "/platform/cron/expire-subscriptions", tag: "Console", summary: "Scheduler: mark expired manual subscriptions (only while self-serve billing is off; POST too)", spec: cronExpireSubscriptions.GET.spec },
  { method: "GET", path: "/platform/cron/expire-trials", tag: "Console", summary: "Scheduler: suspend workspaces whose trial ended (only while self-serve billing is off; POST too)", spec: cronExpireTrials.GET.spec },
  { method: "GET", path: "/platform/cron/warn-trials", tag: "Console", summary: "Scheduler: trial-ending warnings at 5 days and 1 day (only while self-serve billing is off; POST too)", spec: cronWarnTrials.GET.spec },
  { method: "PATCH", path: "/tenant/fleet/incidents/[incidentId]", tag: "Fleet", summary: "Resolve, declare a total loss, reopen or update the insurance claim of a trip incident", spec: fltIncident.PATCH.spec },
  { method: "POST", path: "/tenant/fleet/payments/upload", tag: "Fleet", summary: "Start a payment-evidence upload (returns an upload ticket)", spec: fltPaymentUpload.POST.spec },
  { method: "GET", path: "/tenant/fleet/transporters/[id]/statement", tag: "Fleet", summary: "Transporter statement for a period (from/to YYYY-MM-DD, to exclusive; default this month)", spec: fltTransporterStatement.GET.spec },
  { method: "POST", path: "/tenant/fleet/transports/[id]/settlement", tag: "Fleet", summary: "Compute or recompute a finished trip's settlement", spec: fltTripSettlement.POST.spec },
  { method: "GET", path: "/tenant/fleet/ledger/deliveries", tag: "Fleet", summary: "Fleet ledger: client payments (optional customerId; cursor paged)", spec: fltLedgerDeliveries.GET.spec },
  { method: "GET", path: "/tenant/fleet/ledger/expenses", tag: "Fleet", summary: "Fleet ledger: expenses and other outflows (cursor paged)", spec: fltLedgerExpenses.GET.spec },
  { method: "GET", path: "/tenant/fleet/ledger/transports", tag: "Fleet", summary: "Fleet ledger: trips (optional transporterId; cursor paged)", spec: fltLedgerTransports.GET.spec },
  { method: "GET", path: "/tenant/fleet/transports/[id]/incidents", tag: "Fleet", summary: "A trip's incidents, newest first", spec: fltTripIncidents.GET.spec },
  { method: "POST", path: "/tenant/fleet/transports/[id]/incidents", tag: "Fleet", summary: "Report an incident on a trip in transit", spec: fltTripIncidents.POST.spec },
  { method: "POST", path: "/tenant/fleet/transports/[id]/milestones", tag: "Fleet", summary: "Record that a trip loaded, departed or arrived", spec: fltTripMilestones.POST.spec },
  { method: "PATCH", path: "/tenant/fleet/transports/[id]/trip-legs/[legId]/status", tag: "Fleet", summary: "Set a trip leg's status (stamps start and completion)", spec: fltTripLegStatus.PATCH.spec },
  { method: "DELETE", path: "/client/drivers/[id]", tag: "Client portal", summary: "Remove a driver from the account (kept for history, marked inactive)", spec: migClientDriversOne.DELETE.spec },
  { method: "GET", path: "/client/drivers", tag: "Client portal", summary: "The account's active drivers", spec: migClientDrivers.GET.spec },
  { method: "POST", path: "/client/drivers", tag: "Client portal", summary: "Add a driver to the account", spec: migClientDrivers.POST.spec },
  { method: "POST", path: "/client/kyc/upload", tag: "Client portal", summary: "COM-001: a client uploads a KYC document (photo or PDF, 8 MB)", spec: migClientKycUpload.POST.spec },
  { method: "PATCH", path: "/client/profile", tag: "Client portal", summary: "The account's contact details and display name", spec: migClientProfile.PATCH.spec },
  { method: "DELETE", path: "/client/vehicles/[id]", tag: "Client portal", summary: "Remove a vehicle from the account (kept for history, marked inactive)", spec: migClientVehiclesOne.DELETE.spec },
  { method: "GET", path: "/client/vehicles", tag: "Client portal", summary: "The account's active vehicles", spec: migClientVehicles.GET.spec },
  { method: "POST", path: "/client/vehicles", tag: "Client portal", summary: "Add a vehicle (a removed one with the same plate comes back)", spec: migClientVehicles.POST.spec },
  { method: "PATCH", path: "/tenant/clients/[id]/drivers/[driverId]", tag: "Commercial", summary: "Change a client's driver; fields left out keep their value", spec: migClientsDriversOne.PATCH.spec },
  { method: "DELETE", path: "/tenant/clients/[id]/drivers/[driverId]", tag: "Commercial", summary: "Delete a driver, or switch it off when it has fills on record", spec: migClientsDriversOne.DELETE.spec },
  { method: "GET", path: "/tenant/clients/[id]/drivers", tag: "Commercial", summary: "Every driver on a client account, newest first", spec: migClientsDrivers.GET.spec },
  { method: "POST", path: "/tenant/clients/[id]/drivers", tag: "Commercial", summary: "Add a driver to a client account", spec: migClientsDrivers.POST.spec },
  { method: "GET", path: "/tenant/clients/[id]/kyc/[docId]", tag: "Commercial", summary: "D-65: open a client's KYC document through a 5-minute signed link", spec: migClientsKycOne.GET.spec },
  { method: "POST", path: "/tenant/clients/[id]/reset-password", tag: "Commercial", summary: "E-mail the client a temporary password and sign out every session", spec: migClientsResetPassword.POST.spec },
  { method: "GET", path: "/tenant/clients/[id]", tag: "Commercial", summary: "A client account with its stations, vehicles, drivers, latest wallet entries, fills and invoices", spec: migClientsOne.GET.spec },
  { method: "PATCH", path: "/tenant/clients/[id]", tag: "Commercial", summary: "Change a client's terms or details; `allowedStationIds` replaces the station list", spec: migClientsOne.PATCH.spec },
  { method: "PUT", path: "/tenant/clients/[id]/stations", tag: "Commercial", summary: "Replace the stations a client may fuel at", spec: migClientsStations.PUT.spec },
  { method: "PATCH", path: "/tenant/clients/[id]/vehicles/[vehicleId]", tag: "Commercial", summary: "Change a client's vehicle; fields left out keep their value", spec: migClientsVehiclesOne.PATCH.spec },
  { method: "DELETE", path: "/tenant/clients/[id]/vehicles/[vehicleId]", tag: "Commercial", summary: "Delete a vehicle, or switch it off when it has fills on record", spec: migClientsVehiclesOne.DELETE.spec },
  { method: "GET", path: "/tenant/clients/[id]/vehicles", tag: "Commercial", summary: "Every vehicle on a client account, newest first", spec: migClientsVehicles.GET.spec },
  { method: "POST", path: "/tenant/clients/[id]/vehicles", tag: "Commercial", summary: "Register a vehicle on a client account (plates are unique per client)", spec: migClientsVehicles.POST.spec },
  { method: "GET", path: "/tenant/clients/dispense/lookup", tag: "Commercial", summary: "COM-002: client vehicles allowed at a station, by plate (?stationId=&query=), with the account's headroom and drivers", spec: migClientsDispenseLookup.GET.spec },
  { method: "GET", path: "/tenant/clients/dispense", tag: "Commercial", summary: "The latest 50 client fills (?stationId= for one station)", spec: migClientsDispense.GET.spec },
  { method: "POST", path: "/tenant/clients/dispense", tag: "Commercial", summary: "SEC-007: dispensing on a client account is allowed for web users with clients:write and for field staff who record sales on the mobile app (shifts/reports write)", spec: migClientsDispense.POST.spec },
  { method: "GET", path: "/tenant/clients/invoices/[id]", tag: "Commercial", summary: "FIN-001: one client invoice with its lines", spec: migClientsInvoicesOne.GET.spec },
  { method: "POST", path: "/tenant/clients/invoices/[id]", tag: "Commercial", summary: "FIN-001: issue a draft (assigns the number and due date), cancel, or write off an overdue invoice", spec: migClientsInvoicesOne.POST.spec },
  { method: "GET", path: "/tenant/clients/invoices", tag: "Commercial", summary: "FIN-001: client invoices", spec: migClientsInvoices.GET.spec },
  { method: "POST", path: "/tenant/clients/invoices/run", tag: "Commercial", summary: "FIN-001: draft due invoices now instead of waiting for the nightly job (this workspace only)", spec: migClientsInvoicesRun.POST.spec },
  { method: "GET", path: "/tenant/clients", tag: "Commercial", summary: "Client accounts, newest first", spec: migClients.GET.spec },
  { method: "POST", path: "/tenant/clients", tag: "Commercial", summary: "Open a client account (and the stations it may fuel at)", spec: migClients.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/activity-logs", tag: "Station", summary: "One station's activity log (?action=&date=&from=&to=&userId=&status=, ?page= or ?cursor=)", spec: migStationOneActivityLogs.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/cash/[movementId]", tag: "Station", summary: "STN-008: confirm or dispute a lodgement against the bank, or void a wrong entry", spec: migStationsCashOne.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/cash", tag: "Station", summary: "STN-008: cash position and the latest safe drops and lodgements", spec: migStationsCash.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/cash", tag: "Station", summary: "STN-008: record a safe drop or a bank lodgement", spec: migStationsCash.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/days/[dayId]/actions", tag: "Station", summary: "STN-001: move a day through its lifecycle", spec: migStationsDaysActions.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/days/[dayId]/payments", tag: "Station", summary: "STN-006: POS and transfer payments recorded against the day's sales", spec: migStationsDaysPayments.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/days/[dayId]/payments", tag: "Station", summary: "Bulk verify or reject", spec: migStationsDaysPayments.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/days/[dayId]", tag: "Station", summary: "One day: frozen totals once submitted, live totals before; plus its history", spec: migStationsDaysOne.GET.spec },
  { method: "DELETE", path: "/tenant/stations/[id]/days/[dayId]/tenders/[tenderId]", tag: "Station", summary: "STN-004: remove a tender entered by mistake (only while the day is with the station)", spec: migStationsDaysTendersOne.DELETE.spec },
  { method: "GET", path: "/tenant/stations/[id]/days/[dayId]/tenders", tag: "Station", summary: "STN-004: the day's tenders", spec: migStationsDaysTenders.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/days/[dayId]/tenders", tag: "Station", summary: "STN-004: record a tender (cash, POS, transfer…) against the day", spec: migStationsDaysTenders.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/days", tag: "Station", summary: "STN-001: recent station days, newest first", spec: migStationsDays.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/days", tag: "Station", summary: "Open today's day (or a past date not yet opened)", spec: migStationsDays.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/dippings", tag: "Station", summary: "Record a tank dip", spec: migStationsDippings.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/dippings", tag: "Station", summary: "The station's dip history (?page= for one merged, paged list)", spec: migStationsDippings.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/dipping-sessions/[sessionId]/closings/[closingId]/correct", tag: "Station", summary: "Correct a closing dip on a session", spec: migStationsDippingSessionsClosingsCorrect.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/dipping-sessions/[sessionId]/closings", tag: "Station", summary: "Record a closing dip on a session (and the sale it generates)", spec: migStationsDippingSessionsClosings.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/dipping-sessions/[sessionId]/correct", tag: "Station", summary: "Correct a session's opening dip", spec: migStationsDippingSessionsCorrect.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/dipping-sessions/[sessionId]", tag: "Station", summary: "PRC-002: the session's running price and whether a price-change reading is due", spec: migStationsDippingSessionsOne.GET.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/dipping-sessions/[sessionId]", tag: "Station", summary: "Complete a dipping session", spec: migStationsDippingSessionsOne.PATCH.spec },
  { method: "POST", path: "/tenant/stations/[id]/dipping-sessions", tag: "Station", summary: "Open a dipping session on a tank (opening dip in litres or cm)", spec: migStationsDippingSessions.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/dipping-sessions", tag: "Station", summary: "The station's dipping sessions with their closings", spec: migStationsDippingSessions.GET.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/expenses/[expenseId]", tag: "Station", summary: "FIN-004: approve or reject a station expense (legal transitions only, separation of duties, owner above the policy threshold)", spec: migStationsExpensesOne.PATCH.spec },
  { method: "GET", path: "/tenant/stations/[id]/expenses", tag: "Station", summary: "The station's expenses, newest first (?status=, ?page= for offset paging with who recorded and approved)", spec: migStationsExpenses.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/expenses", tag: "Station", summary: "Record a station expense for approval", spec: migStationsExpenses.POST.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/location-photo", tag: "Station", summary: "Save the station's photo and position captured on site (station-info staff lose the right once used)", spec: migStationsLocationPhoto.PATCH.spec },
  { method: "GET", path: "/tenant/stations/[id]/prices", tag: "Station", summary: "The station's price history, newest first", spec: migStationsPrices.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/prices", tag: "Station", summary: "PRC-001: set a price through the price service; a big jump (or a proposer without price rights) waits for approval", spec: migStationsPrices.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/pumps", tag: "Station", summary: "The station's pumps with their tank and nozzles", spec: migStationsPumps.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/pumps", tag: "Station", summary: "Add a pump and its nozzles on one of the station's tanks", spec: migStationsPumps.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]", tag: "Station", summary: "A station with staff, tanks, pumps, latest prices and its ledger", spec: migStationsOne.GET.spec },
  { method: "PATCH", path: "/tenant/stations/[id]", tag: "Station", summary: "Edit a station's details or managers", spec: migStationsOne.PATCH.spec },
  { method: "DELETE", path: "/tenant/stations/[id]", tag: "Station", summary: "Delete a station", spec: migStationsOne.DELETE.spec },
  { method: "POST", path: "/tenant/stations/[id]/sales-logs/[salesLogId]/correct-price", tag: "Station", summary: "Correct the price a sale was recorded at", spec: migStationsSalesLogsCorrectPrice.POST.spec },
  { method: "PUT", path: "/tenant/stations/[id]/sales-logs/[salesLogId]/edit", tag: "Station", summary: "Edit a sales log and its payments", spec: migStationsSalesLogsEdit.PUT.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/sales-logs/[salesLogId]/payments/[paymentId]", tag: "Station", summary: "Approve or reject one POS or transfer payment on a sale", spec: migStationsSalesLogsPaymentsOne.PATCH.spec },
  { method: "DELETE", path: "/tenant/stations/[id]/sales-logs/[salesLogId]/payments/[paymentId]", tag: "Station", summary: "Remove one payment from a sale", spec: migStationsSalesLogsPaymentsOne.DELETE.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/sales-logs/[salesLogId]", tag: "Station", summary: "Reviews must target a single POS or transfer payment, not the whole sale", spec: migStationsSalesLogsOne.PATCH.spec },
  { method: "DELETE", path: "/tenant/stations/[id]/sales-logs/[salesLogId]", tag: "Station", summary: "Delete a pending, draft or rejected sales log and its payments", spec: migStationsSalesLogsOne.DELETE.spec },
  { method: "GET", path: "/tenant/stations/[id]/sales-logs", tag: "Station", summary: "The station's sales logs (?page= for offset paging)", spec: migStationsSalesLogs.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/sales-logs", tag: "Station", summary: "Record a sale; the price comes from the station's price control at the log date, never from the request", spec: migStationsSalesLogs.POST.spec },
  { method: "POST", path: "/tenant/stations/[id]/shifts/[shiftId]/close", tag: "Station", summary: "Close a shift: closing meter and the cash, POS and transfer declared", spec: migStationsShiftsClose.POST.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/shifts/[shiftId]/edit", tag: "Station", summary: "Edit a shift's meters and declared takings", spec: migStationsShiftsEdit.PATCH.spec },
  { method: "POST", path: "/tenant/stations/[id]/shifts/[shiftId]/reconcile", tag: "Station", summary: "Reconcile a closed shift", spec: migStationsShiftsReconcile.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/shifts", tag: "Station", summary: "The station's shift logs, newest first (?page= for offset paging, else ?cursor=)", spec: migStationsShifts.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/shifts", tag: "Station", summary: "Open a shift on a nozzle", spec: migStationsShifts.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/staff", tag: "Station", summary: "Staff assigned to the station", spec: migStationsStaff.GET.spec },
  { method: "GET", path: "/tenant/stations/[id]/stock-reports", tag: "Station", summary: "Daily stock reports with their tank dippings, newest first (?cursor=&take=)", spec: migStationsStockReports.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/stock-reports", tag: "Station", summary: "Record a daily stock report and its dippings (one per station per day)", spec: migStationsStockReports.POST.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/tanks/[tankId]", tag: "Station", summary: "Edit a tank", spec: migStationsTanksOne.PATCH.spec },
  { method: "GET", path: "/tenant/stations/[id]/tanks/[tankId]/stock-movements", tag: "Station", summary: "A tank's stock movements, newest first (?page=&take=, ?search= on the notes)", spec: migStationsTanksStockMovements.GET.spec },
  { method: "GET", path: "/tenant/stations/[id]/tanks", tag: "Station", summary: "The station's tanks, with pump and dipping counts", spec: migStationsTanks.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/tanks", tag: "Station", summary: "Add a tank; any opening stock is booked as an opening balance movement", spec: migStationsTanks.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/tickets/[ticketId]", tag: "Station", summary: "One of the station's tickets, with how it came about", spec: migStationsTicketsOne.GET.spec },
  { method: "GET", path: "/tenant/stations/[id]/tickets", tag: "Station", summary: "The station's tickets, newest first", spec: migStationsTickets.GET.spec },
  { method: "POST", path: "/tenant/stations/[id]/tickets", tag: "Station", summary: "Raise a ticket at the station (from the mobile app)", spec: migStationsTickets.POST.spec },
  { method: "GET", path: "/tenant/stations/[id]/waybills", tag: "Station", summary: "Waybill allocations to the station with the transport behind each (?page= for offset paging, else all)", spec: migStationsWaybills.GET.spec },
  { method: "GET", path: "/tenant/stations/activity-logs", tag: "Station", summary: "Returns activity logs scoped to the caller's allowed stations", spec: migStationsActivityLogs.GET.spec },
  { method: "GET", path: "/tenant/stations", tag: "Station", summary: "The workspace's stations in the active organisation, with today's sales and stock (?page=, ?salesMin/Max, ?stockMin/Max, ?stationId=)", spec: migStations.GET.spec },
  { method: "POST", path: "/tenant/stations", tag: "Station", summary: "Create a station (code allocated per state) with its managers", spec: migStations.POST.spec },
  { method: "GET", path: "/tenant/stations/stats", tag: "Station", summary: "Stations dashboard: stock, sales against the previous period, waybill remaining and sold (?stationId=&productType=&from=&to=)", spec: migStationsStats.GET.spec },
  { method: "GET", path: "/tenant/stations/stock", tag: "Station", summary: "Stock across the workspace's stations (station or fleet readers)", spec: migStationsStock.GET.spec },
  { method: "GET", path: "/platform/broadcasts/[id]/messages", tag: "Console", summary: "A broadcast message by message: person, workspace, channel, status and why it failed or was skipped", spec: broadcastMessages.GET.spec },
  { method: "GET", path: "/platform/broadcasts/[id]/messages/export", tag: "Console", summary: "A broadcast's messages as CSV (failed and skipped by default; audited)", spec: broadcastMessagesExport.GET.spec },
  { method: "GET", path: "/platform/tenants/[id]/notes", tag: "Console", summary: "Staff notes on a workspace, pinned first", spec: consoleTenantNotes.GET.spec },
  { method: "POST", path: "/platform/tenants/[id]/notes", tag: "Console", summary: "Add a staff note to a workspace (never shown to it)", spec: consoleTenantNotes.POST.spec },
  { method: "PATCH", path: "/platform/tenants/[id]/notes/[noteId]", tag: "Console", summary: "Change a staff note (author or owner)", spec: consoleTenantNote.PATCH.spec },
  { method: "DELETE", path: "/platform/tenants/[id]/notes/[noteId]", tag: "Console", summary: "Remove a staff note (kept for the audit trail)", spec: consoleTenantNote.DELETE.spec },
  { method: "POST", path: "/tenant/parties", tag: "Counterparties", summary: "Add a counterparty by hand with its roles", spec: parties.POST.spec },
  { method: "POST", path: "/tenant/parties/[id]/roles", tag: "Counterparties", summary: "Add a role to a counterparty by hand", spec: partyRoles.POST.spec },
  { method: "PATCH", path: "/tenant/parties/[id]/roles/[roleId]", tag: "Counterparties", summary: "Switch a counterparty role off or on", spec: partyRole.PATCH.spec },
  { method: "POST", path: "/tenant/parties/[id]/unmerge", tag: "Counterparties", summary: "Undo a merge (roles move back; no money moves)", spec: partyUnmerge.POST.spec },
  { method: "PATCH", path: "/tenant/stations/[id]/generator-logs/[logId]", tag: "Station", summary: "Correct a power-log entry in place (managers; audited with the reason)", spec: generatorLog.PATCH.spec },
  { method: "GET", path: "/tenant/fleet/transporters/[id]/statement/export", tag: "Fleet", summary: "A transporter's monthly statement as CSV or PDF (?month=YYYY-MM&format=csv|pdf; audited)", spec: fltTransporterStatementExport.GET.spec },
  { method: "GET", path: "/partner/statement/export", tag: "Transporter portal", summary: "The transporter's monthly statement as CSV or PDF (?month=YYYY-MM&format=csv|pdf)", spec: partnerStatementExport.GET.spec },
  { method: "GET", path: "/partner/trips/[id]", tag: "Transporter portal", summary: "One trip: timeline, driver check-ins, drops, proofs of delivery, incidents and settlement", spec: partnerTrip.GET.spec },
  { method: "POST", path: "/partner/forgot-password", tag: "Transporter portal", summary: "E-mail a set-password link to a portal login (always answers sent)", spec: partnerForgotPassword.POST.spec },
  { method: "GET", path: "/partner/sessions", tag: "Transporter portal", summary: "Where this portal login is signed in", spec: partnerSessions.GET.spec },
  { method: "DELETE", path: "/partner/sessions", tag: "Transporter portal", summary: "Sign this portal login out everywhere else", spec: partnerSessions.DELETE.spec },
  { method: "DELETE", path: "/partner/sessions/[id]", tag: "Transporter portal", summary: "Sign one of this portal login's sessions out", spec: partnerSession.DELETE.spec },
  { method: "GET", path: "/tenant/fleet/compliance-documents/register", tag: "Fleet", summary: "Every active truck's and driver's documents, and what needs attention (expired, expiring, not recorded)", spec: fltComplianceRegister.GET.spec },
  { method: "GET", path: "/tenant/fleet/drivers/[id]/cash", tag: "Fleet", summary: "A driver's trip cash across trips and the open balance", spec: fltDriverCash.GET.spec },
  { method: "GET", path: "/tenant/fleet/exposure/export", tag: "Fleet", summary: "The depot stock & exposure report as CSV (audited)", spec: fltExposureExport.GET.spec },
  { method: "GET", path: "/tenant/fleet/transporters/balances", tag: "Fleet", summary: "Every transporter's balance aged by settlement approval date (owed to and owed by)", spec: fltTransporterBalances.GET.spec },
  { method: "POST", path: "/tenant/driver-trip/[token]/incidents", tag: "Driver", summary: "Driver reports a problem on the trip (breakdown, accident, robbery…); safe to resend", spec: driverTripIncidents.POST.spec },
  { method: "POST", path: "/tenant/finance/invoices/[id]/remind", tag: "Finance", summary: "Send a payment reminder for one unpaid invoice now (once a day; says where to pay)", spec: financeInvoiceRemind.POST.spec },
  { method: "GET", path: "/tenant/ledger/pnl/export", tag: "Finance", summary: "Profit & Loss as CSV or XLSX: month summary, month by month, or the journal lines behind a figure (audited)", spec: ledgerPnlExport.GET.spec },
  { method: "GET", path: "/platform/backups/partitions", tag: "Console", summary: "Large tables: rows, size, partitions and whether one is due for conversion", spec: consoleBackupPartitions.GET.spec },
  { method: "GET", path: "/tenant/ledger/fee-variance/export", tag: "Finance", summary: "The transporter fee variance report as CSV or XLSX, with its fingerprint (owner only, audited)", spec: feeVarianceExport.GET.spec },
  { method: "GET", path: "/client/alerts", tag: "Client portal", summary: "The prepaid low-balance alert: amount, last sent, balance now", spec: clientLowBalanceAlerts.GET.spec },
  { method: "PATCH", path: "/client/alerts", tag: "Client portal", summary: "Set or switch off the prepaid low-balance alert amount", spec: clientLowBalanceAlerts.PATCH.spec },
  { method: "GET", path: "/client/analytics/export", tag: "Client portal", summary: "Use per vehicle over the analytics window as CSV (audited)", spec: clientAnalyticsCsvExport.GET.spec },
  { method: "GET", path: "/platform/billing/settlements/export", tag: "Console", summary: "Settlement statements line by line as CSV (date range, status; audited)", spec: billingSettlementsExport.GET.spec },
  { method: "GET", path: "/platform/billing/revenue", tag: "Console", summary: "Revenue report: MRR by plan, and invoiced, collected and MRR movement per month", spec: billingRevenue.GET.spec },
  { method: "GET", path: "/platform/billing/revenue/export", tag: "Console", summary: "The month-by-month revenue report as CSV (audited)", spec: billingRevenueExport.GET.spec },
  { method: "POST", path: "/platform/security/locked-accounts/unlock", tag: "Console", summary: "Lift a sign-in lockout (staff, workspace user or customer; reason audited)", spec: securityUnlockAccount.POST.spec },
  { method: "GET", path: "/platform/search", tag: "Console", summary: "Console search: workspaces, invoice numbers and support tickets (by permission)", spec: consoleSearchRoute.GET.spec },
  { method: "POST", path: "/tenant/users/role-drift/reapply", tag: "Workspace", summary: "Re-apply recorded role templates to several users; each item checked against the shown difference (ID-007)", spec: roleDriftBulkReapply.POST.spec },
  { method: "GET", path: "/tenant/mfa", tag: "Auth", summary: "Whether two-step sign-in is on for me, and recovery codes left (ID-005)", spec: tenantMfaStatus.GET.spec },
  { method: "POST", path: "/tenant/mfa/setup", tag: "Auth", summary: "Start authenticator enrolment: QR code and key (ID-005)", spec: tenantMfaSetup.POST.spec },
  { method: "POST", path: "/tenant/mfa/enable", tag: "Auth", summary: "Confirm enrolment with a first code; returns recovery codes once (ID-005)", spec: tenantMfaEnable.POST.spec },
  { method: "POST", path: "/tenant/mfa/disable", tag: "Auth", summary: "Turn off your own two-step sign-in with a current code (ID-005)", spec: tenantMfaDisable.POST.spec },
  { method: "DELETE", path: "/tenant/users/[id]/mfa", tag: "Workspace", summary: "Owner resets a staff member's authenticator (signs them out) (ID-005)", spec: tenantUserMfaReset.DELETE.spec },
  { method: "GET", path: "/platform/webhooks/workspaces", tag: "Console", summary: "Support view of workspace webhook endpoints: health and last failure, never secrets (?tenantId=&status=attention)", spec: consoleWebhookSupport.GET.spec },
  { method: "GET", path: "/platform/operations/tenant-walls", tag: "Console", summary: "Database tenant walls: row level security per pilot table, composite tenant FKs and the runtime role", spec: archTenantWalls.GET.spec },
  { method: "GET", path: "/tenant/exceptions/staff-receivables", tag: "Station", summary: "Staff receivables per attendant: cash shortages charged to staff, verified and awaiting verification (format=csv, audited)", spec: excStaffReceivables.GET.spec },
  { method: "POST", path: "/tenant/driver-trip/[token]/photos", tag: "Driver", summary: "Driver uploads a photo from the trip link (loading ticket, seals, delivery note, receipt); returns the file reference", spec: driverTripPhotos.POST.spec },
  { method: "POST", path: "/tenant/driver-trip/[token]/expenses", tag: "Driver", summary: "Driver records a trip expense with its receipt photo from the trip link; safe to resend", spec: driverTripExpenses.POST.spec },
  { method: "POST", path: "/tenant/finance/receipts/[reference]/email", tag: "Finance", summary: "E-mail the receipt for a recorded client payment (FIN-002)", spec: finReceiptEmail.POST.spec },
  { method: "GET", path: "/tenant/finance/collections/notes", tag: "Finance", summary: "A client's collections log: calls, visits, notes and promises to pay (FIN-003)", spec: finCollectionNotes.GET.spec },
  { method: "POST", path: "/tenant/finance/collections/notes", tag: "Finance", summary: "Add a call, visit, note or promise to pay to a client's collections log (FIN-003)", spec: finCollectionNotes.POST.spec },
  { method: "POST", path: "/tenant/finance/collections/notes/[id]/promise", tag: "Finance", summary: "Close an open promise to pay as kept, broken or withdrawn (FIN-003)", spec: finCollectionPromise.POST.spec },
  { method: "GET", path: "/tenant/finance/exports/schedule", tag: "Finance", summary: "The monthly e-mail of the books to the accountant (FIN-010)", spec: finExportSchedule.GET.spec },
  { method: "PUT", path: "/tenant/finance/exports/schedule", tag: "Finance", summary: "Set up the monthly e-mail of the books: addresses, format, day (owner only, FIN-010)", spec: finExportSchedule.PUT.spec },
  { method: "POST", path: "/tenant/finance/exports/schedule/send", tag: "Finance", summary: "E-mail one month's books to the accountant now (owner only, FIN-010)", spec: finExportScheduleSend.POST.spec },
  { method: "POST", path: "/tenant/finance/tax/remittances", tag: "Finance", summary: "Record VAT or WHT paid to NRS for a month; posts to the books (owner only, FIN-011)", spec: finTaxRemittances.POST.spec },
  { method: "POST", path: "/tenant/finance/tax/remittances/[id]/void", tag: "Finance", summary: "Void a wrongly recorded tax payment; reverses its journal (owner only, FIN-011)", spec: finTaxRemittanceVoid.POST.spec },
  { method: "GET", path: "/client/documents/[kind]/[id]", tag: "Client portal", summary: "The client's own invoice, fill receipt or statement (id 'me') as a server PDF with a QR verification code (COM-004)", spec: clientDocumentPdfRoute.GET.spec },
  { method: "GET", path: "/client/approve-link", tag: "Client portal", summary: "What a one-time fill approve link is for (no sign-in; null when not a link of this workspace) (COM-002)", spec: clientFillApproveLink.GET.spec },
  { method: "POST", path: "/client/approve-link", tag: "Client portal", summary: "Approve or decline a waiting fill from its one-time link, until the request expires (no sign-in; audited) (COM-002)", spec: clientFillApproveLink.POST.spec },
  { method: "PUT", path: "/platform/ai-ops/budget", tag: "Console", summary: "Set one workspace's monthly AI budget (reason audited)", spec: aiOpsBudget.PUT.spec },
  { method: "GET", path: "/tenant/billing/invoices/[id]/pdf", tag: "Workspace", summary: "Download one of the workspace's OpsTrack invoices as a PDF (owner)", spec: tenantBillingInvoicePdf.GET.spec },
  { method: "GET", path: "/platform/billing/invoices/[id]/pdf", tag: "Console", summary: "Download a workspace's platform invoice as a PDF (audited)", spec: consoleBillingInvoicePdf.GET.spec },
  { method: "POST", path: "/tenant/billing/coupon", tag: "Workspace", summary: "Owner applies a coupon code to the next plan invoice", spec: tenantBillingCoupon.POST.spec },
  { method: "GET", path: "/tenant/users/[id]/open-work", tag: "Workspace", summary: "Open exceptions, reviews and approval links a staff member holds, and who can take them over (ID-006)", spec: tenantUserOpenWork.GET.spec },
  { method: "GET", path: "/platform/users/role-drift", tag: "Console", summary: "Console staff whose permissions differ from the role or template they were given (ID-007)", spec: consoleStaffRoleDrift.GET.spec },
  { method: "POST", path: "/platform/operations/tenant-restore/preview", tag: "Console", summary: "Tenant-level restore, step 1: a workspace's rows in the restored backup copy that live no longer has, per table (OPS-008)", spec: opsTenantRestorePreview.POST.spec },
  { method: "POST", path: "/platform/operations/tenant-restore/copy", tag: "Console", summary: "Tenant-level restore, step 2: dry run (dryRun: true) or copy chosen rows of one table from the backup copy back into live; a copy needs a reason and the workspace slug typed as confirm (OPS-008)", spec: opsTenantRestoreCopy.POST.spec },
  { method: "POST", path: "/tenant/clients/invoices/[id]/credit-notes", tag: "Commercial", summary: "Owner credit note on an issued invoice: forgives part or all of what is still owed, lowers the client's debt and posts it (Q1, FIN-001)", spec: invoiceCreditNotesQ1.POST.spec },
  { method: "GET", path: "/tenant/mfa/policy", tag: "Workspace", summary: "Who must use two-step sign-in in the workspace, and how many staff still have to set it up (owner, Q5)", spec: tenantMfaPolicy.GET.spec },
  { method: "PUT", path: "/tenant/mfa/policy", tag: "Workspace", summary: "Owner sets the two-step sign-in policy: owners (default), everyone or optional; needs a fresh code (Q5)", spec: tenantMfaPolicy.PUT.spec },
  { method: "GET", path: "/platform/impersonations/users", tag: "Console", summary: "Active users of a workspace a support session can act as, owners first, e-mails masked (Q32)", spec: conSupportSessionUsers.GET.spec },
  { method: "POST", path: "/platform/dsr/[id]/erase", tag: "Console", summary: "Erase a person's personal data for an open deletion request: names, e-mails and phones blanked, logins off; financial, ledger and audit rows kept (Q4, step-up, audited)", spec: conDsrErase.POST.spec },
  { method: "GET", path: "/platform/dsr/retention-policy", tag: "Console", summary: "What is kept after erasure and workspace deletion, and whether hard delete is on (Q4/Q13)", spec: conDsrRetention.GET.spec },
  { method: "PUT", path: "/platform/dsr/retention-policy", tag: "Console", summary: "Keep the buyer name and TIN on invoices kept after workspace deletion (owners, step-up, reason required, Q4)", spec: conDsrRetention.PUT.spec },
  { method: "GET", path: "/tenant/workspace/modules", tag: "Workspace", summary: "The workspace's modules: on, included in the plan but off, or locked by the plan (Q21)", spec: tenantWorkspaceModules.GET.spec },
  { method: "POST", path: "/tenant/workspace/modules", tag: "Workspace", summary: "Owner switches on a module the plan includes (audited; 402 when the plan lacks it) (Q21)", spec: tenantWorkspaceModules.POST.spec },
  { method: "PATCH", path: "/tenant/fleet/transports/[id]/cash/settlement", tag: "Fleet", summary: "Approve a driver cash settlement waiting for a second person (Q12)", spec: tripCashSettlement.PATCH.spec },
  { method: "PATCH", path: "/tenant/fleet/settlement-disputes/[disputeId]", tag: "Fleet", summary: "Accept (as an adjustment on the next statement) or reject a dispute on an approved settlement (Q20)", spec: fleetSettlementDisputeDecide.PATCH.spec },
  { method: "POST", path: "/tenant/fleet/settlements/[settlementId]/disputes", tag: "Fleet", summary: "Record a transporter dispute on an approved settlement (Q20)", spec: fleetSettlementDisputesRaise.POST.spec },
  { method: "POST", path: "/tenant/clients/invoices/[id]/credit-notes/[noteId]/email", tag: "Commercial", summary: "E-mail a credit note PDF to the client (R2-1, FIN-002)", spec: creditNoteEmailR21.POST.spec },
  { method: "POST", path: "/tenant/exceptions/staff-receivables/repayments", tag: "Station", summary: "Record a staff repayment of charged cash shortages: cash (posts Dr 1000 / Cr 1210) or payroll deduction (audited) (R2-2)", spec: excStaffRepayments.POST.spec },
  { method: "GET", path: "/tenant/stations/scorecards/me", tag: "Station", summary: "The signed-in attendant's own scorecard for a period (Q26 my card)", spec: myAttendantScorecard.GET.spec },
  { method: "POST", path: "/tenant/users/[id]/transfer-ownership", tag: "Workspace", summary: "Owner hands workspace ownership to an active colleague; fresh code and typed e-mail (Q31)", spec: tenantOwnershipTransfer.POST.spec },
  { method: "GET", path: "/tenant/users/[id]/approval-limits", tag: "Workspace", summary: "A user's approval limits per expense category or station, with the choices (owner, ID-002)", spec: tenantUserScopedLimits.GET.spec },
  { method: "PUT", path: "/tenant/users/[id]/approval-limits", tag: "Workspace", summary: "Add or change a category or station approval limit; the lowest matching limit applies (owner, fresh code, ID-002)", spec: tenantUserScopedLimits.PUT.spec },
  { method: "DELETE", path: "/tenant/users/[id]/approval-limits/[limitId]", tag: "Workspace", summary: "Remove a category or station approval limit (owner, fresh code, ID-002)", spec: tenantUserScopedLimitRemove.DELETE.spec },
  { method: "POST", path: "/platform/users/role-drift/reapply", tag: "Console", summary: "Re-apply the recorded template or named role preset to several console staff; each item checked against the shown difference (ID-007)", spec: consoleStaffRoleReapply.POST.spec },
  { method: "GET", path: "/platform/users/[id]/open-work", tag: "Console", summary: "Open support tickets and data requests a console staff member holds, and who can take them over (ID-006)", spec: consoleStaffOpenWork.GET.spec },
  { method: "POST", path: "/platform/dsr/[id]/export", tag: "Console", summary: "Copy of a person's data for an export request: build it, e-mail the signed 7-day link, or show the link (Q4, step-up to send, audited)", spec: conDsrExport.POST.spec },
  { method: "GET", path: "/platform/dsr/[id]/export/download", tag: "Console", summary: "Download the copy of a person's data: signed link (no sign-in, 7 days) or console staff (Q4, audited)", spec: conDsrExportDownload.GET.spec },
  { method: "GET", path: "/tenant/clients/invoices/[id]/e-invoice", tag: "Finance", summary: "An invoice's NRS e-invoice: submission, payment status, NRS credit notes, and the signed copy from NRS (live transport) (FIN-011, Q15)", spec: invoiceEInvoice.GET.spec },
  { method: "POST", path: "/webhooks/termii", tag: "Workspace", summary: "Termii SMS delivery reports, signed with X-Termii-Signature (HMAC-SHA512 of the raw body) (NOT-004)", spec: termiiDeliveryWebhook.POST.spec },
  { method: "POST", path: "/tenant/users/me/phone-verification", tag: "Auth", summary: "Text a one-time code to the mobile number on your profile (Termii, SS-002)", spec: phoneVerificationStart.POST.spec },
  { method: "POST", path: "/tenant/users/me/phone-verification/confirm", tag: "Auth", summary: "Confirm your mobile number with the texted code (SS-002)", spec: phoneVerificationConfirm.POST.spec },
  { method: "GET", path: "/platform/sms-provider", tag: "Console", summary: "The SMS provider (Termii): set up or not, balance, sender ids, code route; never the key (NOT-004)", spec: conSmsProvider.GET.spec },
  { method: "GET", path: "/platform/settings/compliance", tag: "Console", summary: "Compliance settings: retention, hard delete, DSR erase, legal grace, link days, NRS e-invoicing mode, bank match threshold", spec: conComplianceSettings.GET.spec },
  { method: "PUT", path: "/platform/settings/compliance", tag: "Console", summary: "Change compliance settings (owners only, fresh second factor, audited; hard delete needs counsel and restore drill dates)", spec: conComplianceSettings.PUT.spec },
];
