import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantActor } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, businessDateOf, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { posSettlementKey, posTakings } from "./bank-reconciliation";

/**
 * FIN-008 (US-4.5): the POS terminal register. Each terminal belongs to a
 * station and settles into one station bank account. Settlements are
 * reconciled per station × settlement account × sale date: the POS takings
 * recorded that day against the bank credit matched on the statement
 * (FIN-007), with the acquirer's fee as the difference.
 */

export type TerminalInput = {
  stationId: string;
  bankAccountId: string;
  terminalId: string;
  label?: string | null;
  acquirer?: string | null;
  settlementLagDays?: number;
  isActive?: boolean;
};

/** Request body for creating a terminal (PATCH takes any part of it). */
export const TerminalBody = z.object({
  stationId: z.string().min(1),
  bankAccountId: z.string().min(1),
  terminalId: z.string().trim().min(4).max(40),
  label: z.string().trim().max(80).optional().nullable(),
  acquirer: z.string().trim().max(80).optional().nullable(),
  settlementLagDays: z.coerce.number().int().min(0).max(7).optional(),
  isActive: z.boolean().optional(),
});


const cleanId = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");

export async function listTerminals(tenantId: string) {
  const rows = await prisma.posTerminal.findMany({
    where: { tenantId },
    orderBy: [{ isActive: "desc" }, { terminalId: "asc" }],
    include: { station: { select: { id: true, name: true } }, bankAccount: { select: { id: true, bankName: true, accountName: true, accountNumber: true } } },
  });
  return rows.map((t) => ({
    id: t.id, terminalId: t.terminalId, label: t.label, acquirer: t.acquirer, settlementLagDays: t.settlementLagDays, isActive: t.isActive,
    station: t.station, bankAccount: { id: t.bankAccount.id, label: `${t.bankAccount.bankName} · ${t.bankAccount.accountName} · ****${t.bankAccount.accountNumber.slice(-4)}` },
  }));
}

async function checkRefs(tenantId: string, stationId: string, bankAccountId: string) {
  const [station, account] = await Promise.all([
    prisma.station.findFirst({ where: { id: stationId, tenantId }, select: { id: true } }),
    prisma.bankAccount.findFirst({ where: { id: bankAccountId, tenantId, scope: "STATION" }, select: { id: true } }),
  ]);
  if (!station) throw new DomainError(404, "station_not_found", "Station not found.");
  if (!account) throw new DomainError(400, "validation_error", "Choose one of the station bank accounts as the settlement account.");
}

const taken = (e: unknown) => (e as { code?: string })?.code === "P2002";

export async function createTerminal(actor: TenantActor, input: TerminalInput) {
  await checkRefs(actor.tenantId, input.stationId, input.bankAccountId);
  const terminalId = cleanId(input.terminalId);
  if (terminalId.length < 4) throw new DomainError(400, "validation_error", "Enter the terminal ID as printed on the slip.");
  try {
    return await prisma.posTerminal.create({
      data: {
        tenantId: actor.tenantId, stationId: input.stationId, bankAccountId: input.bankAccountId, terminalId,
        label: input.label?.trim() || null, acquirer: input.acquirer?.trim() || null, settlementLagDays: input.settlementLagDays ?? 1, isActive: input.isActive ?? true,
      },
    });
  } catch (e) {
    if (taken(e)) throw new DomainError(409, "terminal_id_taken", `Terminal ${terminalId} is already registered.`);
    throw e;
  }
}

export async function updateTerminal(actor: TenantActor, id: string, input: Partial<TerminalInput>) {
  const current = await prisma.posTerminal.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!current) throw new DomainError(404, "not_found", "Terminal not found.");
  const stationId = input.stationId ?? current.stationId;
  const bankAccountId = input.bankAccountId ?? current.bankAccountId;
  if (input.stationId || input.bankAccountId) await checkRefs(actor.tenantId, stationId, bankAccountId);
  try {
    return await prisma.posTerminal.update({
      where: { id },
      data: {
        stationId, bankAccountId,
        ...(input.terminalId !== undefined ? { terminalId: cleanId(input.terminalId) } : {}),
        ...(input.label !== undefined ? { label: input.label?.trim() || null } : {}),
        ...(input.acquirer !== undefined ? { acquirer: input.acquirer?.trim() || null } : {}),
        ...(input.settlementLagDays !== undefined ? { settlementLagDays: input.settlementLagDays } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
  } catch (e) {
    if (taken(e)) throw new DomainError(409, "terminal_id_taken", "Another terminal already has that ID.");
    throw e;
  }
}

export type SettlementRow = {
  key: string; stationId: string; stationName: string; bankAccountLabel: string; terminals: string[]; saleDate: string;
  expected: number; payments: number; settled: number | null; settledOn: string | null; fee: number | null;
  status: "SETTLED" | "AWAITING" | "OVERDUE";
};

/** Settlement status per station × settlement account × sale date between two dates. */
export async function settlementReport(tenantId: string, from: BusinessDate, to: BusinessDate) {
  const policy = await getTenantPolicy(tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const terminals = await prisma.posTerminal.findMany({
    where: { tenantId, isActive: true },
    select: { terminalId: true, stationId: true, bankAccountId: true, settlementLagDays: true, station: { select: { name: true } }, bankAccount: { select: { bankName: true, accountNumber: true } } },
  });
  const groups = new Map<string, { stationId: string; stationName: string; bankAccountId: string; bankAccountLabel: string; terminals: string[]; lag: number }>();
  for (const t of terminals) {
    const k = `${t.stationId}:${t.bankAccountId}`;
    const g = groups.get(k) ?? { stationId: t.stationId, stationName: t.station.name, bankAccountId: t.bankAccountId, bankAccountLabel: `${t.bankAccount.bankName} ****${t.bankAccount.accountNumber.slice(-4)}`, terminals: [], lag: t.settlementLagDays };
    g.terminals.push(t.terminalId);
    g.lag = Math.min(g.lag, t.settlementLagDays);
    groups.set(k, g);
  }
  const rows: SettlementRow[] = [];
  const start = toDbDate(from);
  const end = toDbDate(addDays(to, 1));
  for (const g of groups.values()) {
    const sums = await posTakings(tenantId, g.bankAccountId, [g.stationId], start, end);
    const keys = sums.map((s) => posSettlementKey(g.stationId, g.bankAccountId, s.date));
    const matched = keys.length
      ? await prisma.bankStatementLine.findMany({ where: { tenantId, status: "MATCHED", matchTargetType: "PosSettlement", matchTargetId: { in: keys } }, select: { matchTargetId: true, amount: true, valueDate: true } })
      : [];
    const byKey = new Map(matched.map((m) => [m.matchTargetId!, m]));
    for (const s of sums) {
      const key = posSettlementKey(g.stationId, g.bankAccountId, s.date);
      const m = byKey.get(key);
      const settled = m ? Number(m.amount) : null;
      const due = addDays(s.date as BusinessDate, g.lag + 3);
      rows.push({
        key, stationId: g.stationId, stationName: g.stationName, bankAccountLabel: g.bankAccountLabel, terminals: g.terminals, saleDate: s.date,
        expected: s.amount, payments: s.count, settled, settledOn: m ? fromDbDate(m.valueDate) : null, fee: settled === null ? null : Math.round((s.amount - settled) * 100) / 100,
        status: m ? "SETTLED" : today > due ? "OVERDUE" : "AWAITING",
      });
    }
  }
  rows.sort((a, b) => b.saleDate.localeCompare(a.saleDate) || a.stationName.localeCompare(b.stationName));
  const totals = rows.reduce((t, r) => ({
    expected: t.expected + r.expected, settled: t.settled + (r.settled ?? 0), fees: t.fees + (r.fee ?? 0),
    overdue: t.overdue + (r.status === "OVERDUE" ? r.expected : 0), overdueCount: t.overdueCount + (r.status === "OVERDUE" ? 1 : 0),
  }), { expected: 0, settled: 0, fees: 0, overdue: 0, overdueCount: 0 });
  return { from, to, rows, totals, terminals: terminals.length };
}

/**
 * FIN-008 job: POS takings still not settled after the terminal's lag plus
 * three days become an exception (once per station × account × sale date).
 * Only where a statement for the settlement account has been imported past
 * the due date, so a workspace that hasn't imported its statements yet isn't
 * flooded with false alarms. Category OTHER: a missing settlement is chased
 * with the acquirer, not booked as a cash shortage.
 */
export async function flagOverduePosSettlements(now = new Date(), lookbackDays = 21) {
  const tenants = await prisma.posTerminal.findMany({ where: { isActive: true }, select: { tenantId: true }, distinct: ["tenantId"], take: 5000 });
  let checked = 0;
  let flagged = 0;
  for (const { tenantId } of tenants) {
    const policy = await getTenantPolicy(tenantId, now);
    const today = businessDateOf(now, policy.timezone);
    const report = await settlementReport(tenantId, addDays(today, -lookbackDays), addDays(today, -2));
    const overdue = report.rows.filter((r) => r.status === "OVERDUE");
    checked += report.rows.length;
    if (!overdue.length) continue;
    const owner = await prisma.tenantUser.findFirst({ where: { tenantId, isOwner: true, status: "ACTIVE" }, orderBy: { createdAt: "asc" }, select: { id: true } });
    if (!owner) continue;
    const lastLine = new Map<string, string | null>();
    for (const r of overdue) {
      const bankAccountId = r.key.split(":")[1];
      if (!lastLine.has(bankAccountId)) {
        const l = await prisma.bankStatementLine.findFirst({ where: { tenantId, bankAccountId }, orderBy: { valueDate: "desc" }, select: { valueDate: true } });
        lastLine.set(bankAccountId, l ? fromDbDate(l.valueDate) : null);
      }
      const coveredTo = lastLine.get(bankAccountId);
      const terminal = await prisma.posTerminal.findFirst({ where: { tenantId, stationId: r.stationId, bankAccountId, isActive: true }, orderBy: { settlementLagDays: "asc" }, select: { settlementLagDays: true } });
      const due = addDays(r.saleDate as BusinessDate, (terminal?.settlementLagDays ?? 1) + 3);
      if (!coveredTo || coveredTo <= due) continue;
      const sourceKey = `pos-settlement-overdue:${r.key}`;
      const existing = await prisma.ticket.findUnique({ where: { sourceKey }, select: { id: true } });
      if (existing) continue;
      await prisma.ticket.create({
        data: {
          tenantId,
          stationId: r.stationId,
          raisedById: owner.id,
          category: "OTHER",
          severity: "MEDIUM",
          origin: "SYSTEM",
          title: `POS takings of ₦${r.expected.toLocaleString("en-NG")} from ${r.saleDate} not settled`,
          description: `${r.stationName}: POS takings of ${r.saleDate} (${r.payments} payment${r.payments === 1 ? "" : "s"}, terminals ${r.terminals.join(", ")}) haven't reached ${r.bankAccountLabel}. The statement imported up to ${coveredTo} shows no matching credit. Check with the acquirer, or match the credit on the bank reconciliation page.`,
          status: "OPEN",
          sourceKey,
        },
      });
      flagged++;
    }
  }
  return { checked, flagged };
}
