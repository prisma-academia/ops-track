import { prisma } from "@/lib/db/client";
import type { TenantDb } from "@/lib/db/rls";

/**
 * ARCH-003: the business records the ledger syncs (lib/ledger, lib/tax,
 * lib/finance) read by id. A sync is handed only the record's id, from a
 * request, the worker or `npm run ledger:sync`, and takes the tenant from
 * the row it loads, so these loaders accept the id alone. The tenant guard
 * (lib/db/extension.ts) still filters them in tenant context; in the
 * platform context of the backfill script they read the row as stored.
 *
 * Each loader keeps the select its sync needs, so the shape stays typed.
 * `db` is the open transaction when the caller has one.
 */
type Db = TenantDb;

export function ledgerSourcesRepo(db: Db = prisma) {
  return {
    /** FIN-007 / D-53: a lodgement (or other cash movement). */
    cashMovement(id: string) {
      return db.cashMovement.findUnique({
        where: { id },
        select: { id: true, tenantId: true, stationId: true, type: true, status: true, amount: true, occurredAt: true, decidedAt: true, decidedById: true, recordedById: true, reference: true },
      });
    },

    /** FIN-011: a fleet payment (supplier or transporter outflow). */
    transaction(id: string) {
      return db.transaction.findUnique({
        where: { id },
        select: { id: true, tenantId: true, type: true, category: true, amount: true, paymentMethod: true, supplierId: true, transporterId: true, transportId: true, orderId: true, reference: true, createdAt: true },
      });
    },

    /** FIN-007 / FIN-008: a bank statement line, with what it was matched to. */
    bankStatementLine(id: string) {
      return db.bankStatementLine.findUnique({
        where: { id },
        select: { id: true, tenantId: true, bankAccountId: true, status: true, matchKind: true, matchDetail: true, matchedAt: true, matchedById: true, amount: true, valueDate: true, description: true, note: true },
      });
    },

    /** DM-003: an expense, as the ledger and the approval flow need it. */
    expenseForLedger(id: string) {
      return db.expense.findUnique({
        where: { id },
        select: { id: true, tenantId: true, status: true, amount: true, paymentMethod: true, stationId: true, description: true, createdAt: true, approvedById: true, voidReason: true, voidedById: true, voidedAt: true },
      });
    },

    /** FIN-004: the whole expense row (approve and void read every field). */
    expense(id: string) {
      return db.expense.findUnique({ where: { id } });
    },

    /** DM-003: an approved trip settlement. */
    tripSettlement(id: string) {
      return db.tripSettlement.findUnique({
        where: { id },
        select: { id: true, tenantId: true, transportId: true, transporterId: true, status: true, feeGross: true, lines: true, approvedAt: true, approvedById: true },
      });
    },

    /** DM-003: a station day and its approved summary. */
    stationDay(id: string) {
      return db.stationDay.findUnique({
        where: { id },
        select: { id: true, tenantId: true, stationId: true, businessDate: true, status: true, approvedAt: true, summary: true, approvedById: true },
      });
    },

    /** FIN-011: a tax entry (every field: the posting rule reads most of them). */
    taxEntry(id: string) {
      return db.taxEntry.findUnique({ where: { id } });
    },

    /** Q1/Q2 (FIN-001/FIN-002): a credit note or write-off on a client invoice, with its invoice number. */
    clientInvoiceAdjustment(id: string) {
      return db.clientInvoiceAdjustment.findUnique({
        where: { id },
        select: { id: true, tenantId: true, invoiceId: true, clientId: true, kind: true, number: true, amount: true, vatAmount: true, vatReversed: true, reason: true, createdById: true, createdAt: true, journalId: true, invoice: { select: { invoiceNumber: true } } },
      });
    },

    /** DM-003: a client fill, with the client's billing model, for its posting. */
    clientFuelOrderForLedger(id: string) {
      return db.clientFuelOrder.findUnique({
        where: { id },
        select: { id: true, tenantId: true, stationId: true, clientId: true, productType: true, liters: true, totalAmount: true, status: true, dispensedAt: true, createdAt: true, managerId: true, client: { select: { billingModel: true } } },
      });
    },

    /** DM-003: a fleet trip with its order cost and drops, for the product-lifted, station-receipt and transit-loss postings. */
    transportForLedger(id: string) {
      return db.transport.findUnique({
        where: { id },
        select: {
          id: true, tenantId: true, status: true, productType: true, litersCarried: true, litersLost: true, transporterId: true,
          loadedAt: true, departedAt: true, arrivedAt: true, completedAt: true, createdAt: true,
          order: { select: { id: true, supplierId: true, productType: true, pricePerLitre: true, loadingCostPerLitre: true, paymentPaid: true } },
          deliveries: { select: { id: true, isTransfer: true, stationId: true, litersReceived: true, updatedAt: true, waybillAllocations: { select: { stationId: true, litersReceived: true, deliveredAt: true } } } },
        },
      });
    },

    /** DM-009: who signed a cut-over report, for the sign-off card. */
    signer(id: string) {
      return db.tenantUser.findUnique({ where: { id }, select: { firstName: true, lastName: true, email: true } });
    },
  };
}

export type LedgerSourcesRepo = ReturnType<typeof ledgerSourcesRepo>;
