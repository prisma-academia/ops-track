/**
 * DM-003: bring the ledger in line with station days and expenses approved
 * before the ledger was wired (or after a failed post).
 *   npm run ledger:sync -- [--tenant <id>] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 * Safe to run any time: an approved day ends with exactly one live journal
 * (none otherwise), an approved expense with exactly one, and an online
 * client payment with one journal per part (receivables, wallet credit),
 * and an approved trip settlement with one. FIN-011: every live tax entry
 * with its journal, and cancelled ones with theirs reversed. FIN-007: every
 * lodgement (made / cleared / voided) and every POS settlement match; fleet
 * supplier and transporter payments (cash part). DM-003: client fills
 * (dispensed and voided) and trips (product lifted, own-station receipts,
 * transit losses).
 */
import "dotenv/config";
import { prisma } from "../lib/db/client";
import { runWithContext } from "../lib/db/tenant-context";
import { syncStationDay } from "../lib/ledger/station-day";
import { syncExpense } from "../lib/ledger/expense";
import { syncClientCredit, syncClientPayment } from "../lib/ledger/client-payments";
import { syncSettlement } from "../lib/ledger/settlement";
import { reverseTaxJournalsQuietly, syncTaxEntry } from "../lib/tax/entries";
import { syncLodgement } from "../lib/ledger/cash-custody";
import { syncPosSettlement } from "../lib/ledger/pos-settlement";
import { syncFleetPayment } from "../lib/ledger/fleet-payments";
import { syncIncidentRecovery, syncSettlementDispute, syncTripCash } from "../lib/fleet/fleet-ledger";
import { syncExplainedBankLine } from "../lib/ledger/bank-lines";
import { syncRemittance } from "../lib/tax/remittances";
import { syncInvoiceAdjustment } from "../lib/ledger/client-invoice-adjustments";
import { syncClientFill } from "../lib/ledger/client-fills";
import { syncTripInventory } from "../lib/ledger/trip-inventory";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const tenantId = arg("tenant");
  const from = arg("from");
  const to = arg("to");
  for (const d of [from, to]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Bad date "${d}" (use YYYY-MM-DD).`);
  await runWithContext({ mode: "platform", tenantId: null }, async () => {
    const days = await prisma.stationDay.findMany({
      where: {
        status: { in: ["APPROVED", "LOCKED", "REOPENED"] },
        ...(tenantId ? { tenantId } : {}),
        ...(from || to ? { businessDate: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lte: new Date(`${to}T00:00:00Z`) } : {}) } } : {}),
      },
      select: { id: true },
      orderBy: { businessDate: "asc" },
    });
    let posted = 0;
    let reversed = 0;
    let failed = 0;
    for (const d of days) {
      try {
        const r = await syncStationDay(d.id);
        if (r.posted) posted++;
        reversed += r.reversed;
      } catch (e) {
        failed++;
        console.error(`Day ${d.id}: ${e instanceof Error ? e.message : e}`);
      }
    }
    console.log(`Checked ${days.length} day(s): ${posted} posted, ${reversed} reversed, ${failed} failed.`);

    const range = from || to ? { createdAt: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lt: new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000) } : {}) } } : {};
    const expenses = await prisma.expense.findMany({ where: { status: { in: ["APPROVED", "VOIDED"] }, ...(tenantId ? { tenantId } : {}), ...range }, select: { id: true } });
    let expFailed = 0;
    for (const e of expenses) {
      try {
        await syncExpense(e.id);
      } catch (err) {
        expFailed++;
        console.error(`Expense ${e.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked ${expenses.length} approved or voided expense(s), ${expFailed} failed.`);
    failed += expFailed;

    const payments = await prisma.clientWalletLedger.findMany({
      where: { type: { in: ["DEPOSIT", "INVOICE_PAYMENT", "DEBT_SETTLEMENT"] }, reference: { not: null }, ...(tenantId ? { tenantId } : {}), ...range },
      select: { tenantId: true, reference: true },
      distinct: ["tenantId", "reference"],
    });
    let payFailed = 0;
    for (const p of payments) {
      try {
        await syncClientPayment(p.tenantId, p.reference!);
      } catch (err) {
        payFailed++;
        console.error(`Payment ${p.reference}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked ${payments.length} client payment(s), ${payFailed} failed.`);
    failed += payFailed;

    // FIN-002: wallet credit applied to invoices.
    const credits = await prisma.clientWalletLedger.findMany({
      where: { type: "CREDIT_APPLIED", reference: { not: null }, ...(tenantId ? { tenantId } : {}), ...range },
      select: { tenantId: true, reference: true },
    });
    let creditFailed = 0;
    for (const c of credits) {
      try {
        await syncClientCredit(c.tenantId, c.reference!);
      } catch (err) {
        creditFailed++;
        console.error(`Credit ${c.reference}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked ${credits.length} wallet credit application(s), ${creditFailed} failed.`);
    failed += creditFailed;

    const settlements = await prisma.tripSettlement.findMany({ where: { status: "APPROVED", ...(tenantId ? { tenantId } : {}), ...(from || to ? { approvedAt: range.createdAt } : {}) }, select: { id: true } });
    let setFailed = 0;
    for (const s of settlements) {
      try {
        await syncSettlement(s.id);
      } catch (err) {
        setFailed++;
        console.error(`Settlement ${s.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked ${settlements.length} approved trip settlement(s), ${setFailed} failed.`);
    failed += setFailed;

    // FIN-011: tax entries (invoice VAT, WHT withheld by clients and from suppliers).
    const taxRange = from || to ? { businessDate: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lte: new Date(`${to}T00:00:00Z`) } : {}) } } : {};
    const unposted = await prisma.taxEntry.findMany({ where: { journalId: null, voidedAt: null, ...(tenantId ? { tenantId } : {}), ...taxRange }, select: { id: true } });
    let taxFailed = 0;
    for (const t of unposted) {
      try {
        await syncTaxEntry(t.id);
      } catch (err) {
        taxFailed++;
        console.error(`Tax entry ${t.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    const voided = await prisma.taxEntry.findMany({ where: { voidedAt: { not: null }, journalId: { not: null }, ...(tenantId ? { tenantId } : {}), ...taxRange }, select: { id: true, tenantId: true, journalId: true } });
    const live = voided.length ? await prisma.journal.findMany({ where: { id: { in: voided.map((v) => v.journalId!) }, status: "POSTED" }, select: { id: true } }) : [];
    const stillPosted = new Set(live.map((j) => j.id));
    for (const v of voided.filter((x) => stillPosted.has(x.journalId!))) await reverseTaxJournalsQuietly(v.tenantId, [v], "Tax source cancelled (ledger sync)");
    console.log(`Checked ${unposted.length} unposted tax entr${unposted.length === 1 ? "y" : "ies"} and ${stillPosted.size} cancelled one(s) to reverse, ${taxFailed} failed.`);
    failed += taxFailed;

    // FIN-011: VAT/WHT remittances not yet in the books.
    const remittances = await prisma.taxRemittance.findMany({ where: { journalId: null, voidedAt: null, ...(tenantId ? { tenantId } : {}), ...("businessDate" in taxRange ? { paidOn: taxRange.businessDate } : {}) }, select: { id: true, tenantId: true } });
    let remFailed = 0;
    for (const r of remittances) {
      try {
        await syncRemittance(r.tenantId, r.id);
      } catch (err) {
        remFailed++;
        console.error(`Tax remittance ${r.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked ${remittances.length} unposted tax remittance(s), ${remFailed} failed.`);
    failed += remFailed;

    // Q1/Q2 (FIN-001/FIN-002): credit notes and write-offs on client invoices not yet in the books.
    const adjustments = await prisma.clientInvoiceAdjustment.findMany({ where: { journalId: null, ...(tenantId ? { tenantId } : {}), ...(from || to ? { createdAt: range.createdAt } : {}) }, select: { id: true } });
    let adjFailed = 0;
    for (const a of adjustments) {
      try {
        await syncInvoiceAdjustment(a.id);
      } catch (err) {
        adjFailed++;
        console.error(`Invoice adjustment ${a.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked ${adjustments.length} unposted credit note(s) and write-off(s), ${adjFailed} failed.`);
    failed += adjFailed;

    // FIN-007: lodgements, POS settlements; FIN-011: the cash part of fleet payments.
    const atRange = from || to ? { gte: from ? new Date(`${from}T00:00:00Z`) : undefined, lt: to ? new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000) : undefined } : undefined;
    const lodgements = await prisma.cashMovement.findMany({ where: { type: "LODGEMENT", ...(tenantId ? { tenantId } : {}), ...(atRange ? { occurredAt: atRange } : {}) }, select: { id: true } });
    const posMatched = await prisma.bankStatementLine.findMany({
      where: { matchKind: "POS_SETTLEMENT", ...(tenantId ? { tenantId } : {}), ...(atRange ? { valueDate: atRange } : {}) },
      select: { id: true },
    });
    // Plus lines whose POS journal is still live although the match was undone.
    const posLive = await prisma.journal.findMany({ where: { sourceType: "PosSettlement", status: "POSTED", reversalOfId: null, ...(tenantId ? { tenantId } : {}) }, select: { sourceId: true } });
    const posTodo = [...new Set([...posMatched.map((l) => l.id), ...posLive.flatMap((j) => (j.sourceId ? [j.sourceId] : []))])].map((id) => ({ id }));
    // FIN-007: explained statement lines (bank charges, interest, owner money), and any whose journal outlived the explanation.
    const explained = await prisma.bankStatementLine.findMany({ where: { matchKind: "OTHER", ...(tenantId ? { tenantId } : {}), ...(atRange ? { valueDate: atRange } : {}) }, select: { id: true } });
    const explainedLive = await prisma.journal.findMany({ where: { sourceType: "BankStatementLine", status: "POSTED", reversalOfId: null, ...(tenantId ? { tenantId } : {}) }, select: { sourceId: true } });
    const explainedTodo = [...new Set([...explained.map((l) => l.id), ...explainedLive.flatMap((j) => (j.sourceId ? [j.sourceId] : []))])];
    const payments2 = await prisma.transaction.findMany({
      where: { type: "OUTFLOW", category: { in: ["SUPPLIER_PAYMENT", "TRANSPORT_PAYMENT"] }, ...(tenantId ? { tenantId } : {}), ...range },
      select: { id: true },
    });
    let cashFailed = 0;
    for (const [what, ids, run] of [
      ["Lodgement", lodgements.map((x) => x.id), syncLodgement],
      ["POS line", posTodo.map((x) => x.id), syncPosSettlement],
      ["Fleet payment", payments2.map((x) => x.id), syncFleetPayment],
      ["Explained bank line", explainedTodo, syncExplainedBankLine],
    ] as const) {
      for (const id of ids) {
        try {
          await (run as (id: string) => Promise<unknown>)(id);
        } catch (err) {
          cashFailed++;
          console.error(`${what} ${id}: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
    console.log(`Checked ${lodgements.length} lodgement(s), ${posTodo.length} POS settlement line(s), ${payments2.length} fleet payment(s) and ${explainedTodo.length} explained bank line(s), ${cashFailed} failed.`);
    failed += cashFailed;

    // FLT-010 / FLT-006 follow-ups: driver cash on trips, and insurance recovered on incidents.
    const cashTrips = await prisma.tripCashLine.findMany({ where: { ...(tenantId ? { tenantId } : {}), ...range }, select: { tenantId: true, transportId: true }, distinct: ["transportId"] });
    const recoveries = await prisma.tripIncident.findMany({ where: { claimStatus: { not: "NONE" }, ...(tenantId ? { tenantId } : {}) }, select: { id: true, tenantId: true } });
    let fleetFailed = 0;
    for (const t of cashTrips) {
      try {
        await syncTripCash(t.tenantId, t.transportId);
      } catch (err) {
        fleetFailed++;
        console.error(`Trip cash ${t.transportId}: ${err instanceof Error ? err.message : err}`);
      }
    }
    for (const r of recoveries) {
      try {
        await syncIncidentRecovery(r.tenantId, r.id);
      } catch (err) {
        fleetFailed++;
        console.error(`Incident recovery ${r.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    // Q20: accepted disputes on approved settlements (adjustments).
    const disputes = await prisma.settlementDispute.findMany({ where: { status: "ACCEPTED", ...(tenantId ? { tenantId } : {}) }, select: { id: true, tenantId: true } });
    for (const a of disputes) {
      try {
        await syncSettlementDispute(a.tenantId, a.id);
      } catch (err) {
        fleetFailed++;
        console.error(`Settlement adjustment ${a.id}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.log(`Checked driver cash on ${cashTrips.length} trip(s), ${recoveries.length} incident claim(s) and ${disputes.length} settlement adjustment(s), ${fleetFailed} failed.`);
    failed += fleetFailed;

    // DM-003: client fills on account and prepaid (voided ones are reversed), and trip inventory.
    const fills = await prisma.clientFuelOrder.findMany({ where: { status: { in: ["DISPENSED", "VOIDED"] }, ...(tenantId ? { tenantId } : {}), ...range }, select: { id: true } });
    const trips = await prisma.transport.findMany({ where: { ...(tenantId ? { tenantId } : {}), ...range }, select: { id: true } });
    let invFailed = 0;
    for (const [what, ids, run] of [
      ["Client fill", fills.map((x) => x.id), syncClientFill],
      ["Trip", trips.map((x) => x.id), syncTripInventory],
    ] as const) {
      for (const id of ids) {
        try {
          await (run as (id: string) => Promise<unknown>)(id);
        } catch (err) {
          invFailed++;
          console.error(`${what} ${id}: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
    console.log(`Checked ${fills.length} client fill(s) and ${trips.length} trip(s), ${invFailed} failed.`);
    failed += invFailed;
    if (failed) process.exitCode = 1;
  });
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); },
);
