import { prisma } from "@/lib/db/client";
import type { AgeingSide } from "@/lib/generated/prisma/client";
import { fleetLedgerWhere } from "@/lib/finance/fleet-ledger";
import { formatSupplierRow } from "@/lib/fleet/suppliers";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, toDbDate, type BusinessDate } from "@/lib/shared/time";

/**
 * DM-008: receivables and payables ageing (`ar_ageing` / `ap_ageing`,
 * `09` §6) per counterparty and bucket, stored in `party_ageing`.
 *
 * Receivable: issued client invoices by due date, client debt not yet
 * invoiced (current), and fleet customer deliveries not yet paid (due on
 * delivery). Payable: supplier orders not yet paid (due at the order) and
 * transporters' approved settlements less payments, oldest settlement paid
 * first. A projection replaces the tenant's rows, so it is idempotent.
 * Worker-safe: no next/* imports.
 */

export type Bucketed = { current: number; days1to30: number; days31to60: number; days61to90: number; over90: number; total: number; oldestDays: number };
export type OpenItem = { amount: number; daysPastDue: number };

const round = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

/** Bucket open items by days past due (0 or less = current). Pure. */
export function bucketItems(items: OpenItem[]): Bucketed {
  const b: Bucketed = { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0, total: 0, oldestDays: 0 };
  for (const it of items) {
    if (!(it.amount > 0)) continue;
    const d = Math.floor(it.daysPastDue);
    if (d <= 0) b.current += it.amount;
    else if (d <= 30) b.days1to30 += it.amount;
    else if (d <= 60) b.days31to60 += it.amount;
    else if (d <= 90) b.days61to90 += it.amount;
    else b.over90 += it.amount;
    if (d > b.oldestDays) b.oldestDays = d;
    b.total += it.amount;
  }
  return { ...b, current: round(b.current), days1to30: round(b.days1to30), days31to60: round(b.days31to60), days61to90: round(b.days61to90), over90: round(b.over90), total: round(b.total) };
}

/**
 * What is still open of dated charges after `paid` (and any credits) is
 * applied oldest first. Pure. Charges are { amount, at }; negative amounts
 * are credits and are applied like payments.
 */
export function openAfterPayments(charges: { amount: number; at: Date }[], paid: number): { amount: number; at: Date }[] {
  let pool = paid + charges.filter((c) => c.amount < 0).reduce((s, c) => s - c.amount, 0);
  const open: { amount: number; at: Date }[] = [];
  for (const c of [...charges].filter((c) => c.amount > 0).sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const used = Math.min(pool, c.amount);
    pool -= used;
    if (c.amount - used > 0.004) open.push({ amount: round(c.amount - used), at: c.at });
  }
  return open;
}

type PartyRow = { side: AgeingSide; partyType: string; partyId: string; partyName: string; items: OpenItem[] };

const daysPast = (asOf: Date, due: Date | null | undefined) => (due ? Math.floor((asOf.getTime() - Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())) / DAY) : 0);

async function receivables(tenantId: string, asOf: Date): Promise<PartyRow[]> {
  const [invoices, clients, deliveries] = await Promise.all([
    prisma.clientInvoice.findMany({ where: { tenantId, status: { in: ["ISSUED", "UNPAID", "PART_PAID"] } }, select: { clientId: true, totalAmount: true, amountPaid: true, dueAt: true, issuedAt: true } }),
    prisma.client.findMany({ where: { tenantId }, select: { id: true, companyName: true, firstName: true, lastName: true, email: true, outstandingDebt: true } }),
    prisma.delivery.findMany({ where: { tenantId, isTransfer: false, customerId: { not: null }, status: { not: "CLEARED" } }, select: { customerId: true, totalExpectedAmount: true, paymentReceived: true, createdAt: true, customer: { select: { name: true } } } }),
  ]);
  const rows = new Map<string, PartyRow>();
  const row = (partyType: string, partyId: string, partyName: string) => {
    const k = `${partyType}:${partyId}`;
    return rows.get(k) ?? rows.set(k, { side: "RECEIVABLE", partyType, partyId, partyName, items: [] }).get(k)!;
  };
  const clientName = new Map(clients.map((c) => [c.id, c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || c.email]));
  const invoiced = new Map<string, number>();
  for (const inv of invoices) {
    const open = Number(inv.totalAmount) - Number(inv.amountPaid);
    if (open <= 0) continue;
    invoiced.set(inv.clientId, (invoiced.get(inv.clientId) ?? 0) + open);
    row("Client", inv.clientId, clientName.get(inv.clientId) ?? "Client").items.push({ amount: open, daysPastDue: daysPast(asOf, inv.dueAt ?? inv.issuedAt) });
  }
  for (const c of clients) {
    const notInvoiced = Number(c.outstandingDebt) - (invoiced.get(c.id) ?? 0);
    if (notInvoiced > 0.004) row("Client", c.id, clientName.get(c.id) ?? "Client").items.push({ amount: round(notInvoiced), daysPastDue: 0 });
  }
  for (const d of deliveries) {
    const open = Number(d.totalExpectedAmount) - Number(d.paymentReceived);
    if (open <= 0 || !d.customerId) continue;
    row("Customer", d.customerId, d.customer?.name ?? "Customer").items.push({ amount: open, daysPastDue: daysPast(asOf, d.createdAt) });
  }
  return [...rows.values()];
}

async function payables(tenantId: string, asOf: Date): Promise<PartyRow[]> {
  const [suppliers, settlements, transporters] = await Promise.all([
    prisma.supplier.findMany({
      where: { tenantId },
      select: {
        id: true, name: true, supplierType: true,
        orders: { where: { status: { notIn: ["CANCELLED", "REJECTED", "DRAFT"] } }, select: { createdAt: true, litersOrdered: true, pricePerLitre: true, loadingCostPerLitre: true, supplierShortageLiters: true, paymentPaid: true, transports: { select: { deliveries: { select: { litersReceived: true } } } } } },
      },
    }),
    prisma.tripSettlement.findMany({ where: { tenantId, status: "APPROVED", transporterId: { not: null } }, select: { transporterId: true, feeNet: true, approvedAt: true } }),
    prisma.transporter.findMany({ where: { tenantId }, select: { id: true, name: true } }),
  ]);
  const out: PartyRow[] = [];
  const zero = { toNumber: () => 0 };
  for (const s of suppliers) {
    const items: OpenItem[] = [];
    for (const o of s.orders) {
      const open = formatSupplierRow({ outstandingBalance: zero, depositBalance: zero, supplierType: s.supplierType, orders: [o] }).outstandingBalance;
      if (open > 0.004) items.push({ amount: round(open), daysPastDue: daysPast(asOf, o.createdAt) });
    }
    if (items.length) out.push({ side: "PAYABLE", partyType: "Supplier", partyId: s.id, partyName: s.name, items });
  }
  const byTransporter = new Map<string, { amount: number; at: Date }[]>();
  for (const st of settlements) {
    const list = byTransporter.get(st.transporterId!) ?? [];
    list.push({ amount: Number(st.feeNet), at: st.approvedAt ?? asOf });
    byTransporter.set(st.transporterId!, list);
  }
  for (const t of transporters) {
    const charges = byTransporter.get(t.id);
    if (!charges?.length) continue;
    const paid = await prisma.transaction.aggregate({ where: fleetLedgerWhere({ tenantId, type: "OUTFLOW", category: "TRANSPORT_PAYMENT", OR: [{ transporterId: t.id }, { transport: { transporterId: t.id } }] }), _sum: { amount: true } });
    const open = openAfterPayments(charges, Number(paid._sum.amount ?? 0));
    if (open.length) out.push({ side: "PAYABLE", partyType: "Transporter", partyId: t.id, partyName: t.name, items: open.map((o) => ({ amount: o.amount, daysPastDue: daysPast(asOf, o.at) })) });
  }
  return out;
}

/** Re-project one tenant's ageing at its local today. */
export async function projectAgeing(tenantId: string, now = new Date()) {
  const policy = await getTenantPolicy(tenantId, now);
  const asOfDay = businessDateOf(now, policy.timezone) as BusinessDate;
  const asOf = toDbDate(asOfDay);
  const rows = [...(await receivables(tenantId, asOf)), ...(await payables(tenantId, asOf))]
    .map((r) => ({ ...r, b: bucketItems(r.items) }))
    .filter((r) => r.b.total > 0);
  await prisma.$transaction(async (tx) => {
    await tx.partyAgeing.deleteMany({ where: { tenantId } });
    if (rows.length) {
      await tx.partyAgeing.createMany({
        data: rows.map((r) => ({
          tenantId, side: r.side, partyType: r.partyType, partyId: r.partyId, partyName: r.partyName.slice(0, 200), asOf, computedAt: now,
          current: r.b.current.toFixed(2), days1to30: r.b.days1to30.toFixed(2), days31to60: r.b.days31to60.toFixed(2), days61to90: r.b.days61to90.toFixed(2), over90: r.b.over90.toFixed(2), total: r.b.total.toFixed(2), oldestDays: r.b.oldestDays,
        })),
      });
    }
  });
  return { parties: rows.length, asOf: asOfDay };
}

/** Rebuild for a tenant, or every active tenant (nightly job). */
export async function rebuildAgeing(opts: { tenantId?: string; now?: Date } = {}) {
  const tenants = opts.tenantId ? [{ id: opts.tenantId }] : await prisma.tenant.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
  let parties = 0;
  for (const t of tenants) parties += (await projectAgeing(t.id, opts.now)).parties;
  return { tenants: tenants.length, parties };
}

/** Read path for the ageing page and API: rows plus totals per side. */
export async function readAgeing(tenantId: string, side?: AgeingSide) {
  const rows = await prisma.partyAgeing.findMany({ where: { tenantId, ...(side ? { side } : {}) }, orderBy: [{ side: "asc" }, { total: "desc" }], take: 1000 });
  const totals = (s: AgeingSide) => {
    const list = rows.filter((r) => r.side === s);
    const sum = (k: "current" | "days1to30" | "days31to60" | "days61to90" | "over90" | "total") => round(list.reduce((a, r) => a + Number(r[k]), 0));
    return { parties: list.length, current: sum("current"), days1to30: sum("days1to30"), days31to60: sum("days31to60"), days61to90: sum("days61to90"), over90: sum("over90"), total: sum("total") };
  };
  const computedAt = rows.reduce<Date | null>((min, r) => (!min || r.computedAt < min ? r.computedAt : min), null);
  return {
    asOf: rows[0]?.asOf.toISOString().slice(0, 10) ?? null,
    computedAt,
    rows: rows.map((r) => ({ side: r.side, partyType: r.partyType, partyId: r.partyId, partyName: r.partyName, current: Number(r.current), days1to30: Number(r.days1to30), days31to60: Number(r.days31to60), days61to90: Number(r.days61to90), over90: Number(r.over90), total: Number(r.total), oldestDays: r.oldestDays })),
    totals: { RECEIVABLE: totals("RECEIVABLE"), PAYABLE: totals("PAYABLE") },
  };
}
