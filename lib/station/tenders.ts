import { z } from "zod";
import { TENDER_METHODS as CONTRACT_TENDER_METHODS, TenderInput, type TenderMethodName } from "@opstrack/contracts/tenders";
import type { StationDayStatus, TenderMethod } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";

/** STN-004 (US-3.4): tenders are entered while the day is still with the station. */
export const TENDER_EDITABLE: ReadonlySet<StationDayStatus> = new Set(["OPEN", "CLOSING", "RETURNED", "REOPENED"]);
// ARCH-011: the tender schema and methods are part of the shared mobile contracts.
export const TENDER_METHODS: TenderMethod[] = [...CONTRACT_TENDER_METHODS];
export { TenderInput };
/** The contract lists exactly the database enum: a compile error here means they drifted. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const tenderMethodsMatch: Same<TenderMethod, TenderMethodName> = true;
void tenderMethodsMatch;

const r2 = (v: number) => Math.round(v * 100) / 100;

export type TenderTotals = { count: number; total: number; byMethod: Partial<Record<TenderMethod, number>> };
export async function tenderTotals(dayId: string): Promise<TenderTotals> {
  const rows = await prisma.stationDayTender.findMany({ where: { dayId }, select: { method: true, amount: true } });
  const byMethod: TenderTotals["byMethod"] = {};
  let total = 0;
  for (const r of rows) {
    const a = Number(r.amount);
    total += a;
    byMethod[r.method] = r2((byMethod[r.method] ?? 0) + a);
  }
  return { count: rows.length, total: r2(total), byMethod };
}

/** ARCH-009: offline sync adds a tender in the same transaction that records the command. */
type Db = Pick<typeof prisma, "stationDay" | "stationDayTender">;

async function editableDay(actor: TenantActor, stationId: string, dayId: string, db: Db = prisma) {
  if (!hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)) throw new DomainError(403, "forbidden", "You don't have permission to do that.");
  const day = await db.stationDay.findFirst({ where: { id: dayId, tenantId: actor.tenantId, stationId }, select: { id: true, status: true } });
  if (!day) throw new DomainError(404, "not_found", "Station day not found.");
  if (!TENDER_EDITABLE.has(day.status)) {
    throw new DomainError(409, "day_frozen", "Tenders can only change while the day is open, closing, returned or reopened.");
  }
  return day;
}

export async function addTender(actor: TenantActor, stationId: string, dayId: string, input: z.infer<typeof TenderInput>, db: Db = prisma) {
  const day = await editableDay(actor, stationId, dayId, db);
  return db.stationDayTender.create({
    data: {
      tenantId: actor.tenantId,
      dayId: day.id,
      method: input.method,
      amount: input.amount,
      reference: input.reference || null,
      evidenceUrl: input.evidenceUrl || null,
      note: input.note || null,
      createdById: actor.userId,
    },
  });
}

export async function removeTender(actor: TenantActor, stationId: string, dayId: string, tenderId: string) {
  const day = await editableDay(actor, stationId, dayId);
  const deleted = await prisma.stationDayTender.deleteMany({ where: { id: tenderId, dayId: day.id, tenantId: actor.tenantId } });
  if (!deleted.count) throw new DomainError(404, "not_found", "Tender not found.");
}
