import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { Prisma } from "@/lib/generated/prisma/client";
import { tenantScope } from "@/lib/db/repositories/scope";
import { settlementDisputesRepo } from "@/lib/db/repositories/settlement-disputes";
import { assertApproval } from "@/lib/auth/approvals";
import { PERMISSIONS } from "@/lib/auth/permissions";
import type { TenantActor } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";
import { logger } from "@/lib/logger";
import { postSettlementDisputeQuietly } from "@/lib/fleet/fleet-ledger";

/**
 * Q20 (owner decision, FLT-012): a transporter may dispute a settlement after
 * it is approved. The approved settlement stays final (it froze the trip and
 * posted once). Staff decide the dispute:
 *
 *   accept → a signed adjustment (> 0 more owed to the transporter, < 0 less),
 *            dated when accepted, so it is a line on the next statement, adds to
 *            the transporter balance and posts to the ledger
 *            (lib/fleet/fleet-ledger.ts `settlementAdjustmentRule`). Amounts
 *            follow the settlement approval rule (payments rights, approval limits).
 *   reject → closed with a note; nothing moves.
 *
 * One open dispute per settlement at a time; a decided dispute is final, and
 * the transporter can raise a new one.
 */

export const DecideDispute = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("accept"),
    /** Signed: > 0 more is owed to the transporter, < 0 the transporter owes more. */
    amount: z.coerce.number().refine((n) => n !== 0 && Math.abs(n) <= 100_000_000, "Give a non-zero adjustment up to ₦100,000,000."),
    note: z.string().trim().min(3).max(2000),
  }),
  z.object({ decision: z.literal("reject"), note: z.string().trim().min(3).max(2000) }),
]);
export type DecideDisputeInput = z.infer<typeof DecideDispute>;

type DisputeRow = NonNullable<Awaited<ReturnType<ReturnType<typeof settlementDisputesRepo>["findById"]>>>;

export const disputeView = (d: DisputeRow) => ({
  id: d.id,
  settlementId: d.settlementId,
  reason: d.reason,
  raisedAt: d.raisedAt.toISOString(),
  byTransporter: !!d.raisedByMemberId,
  status: d.status,
  decidedAt: d.decidedAt?.toISOString() ?? null,
  decisionNote: d.decisionNote,
  adjustment: d.adjustmentAmount === null ? null : Number(d.adjustmentAmount),
});
export type DisputeView = ReturnType<typeof disputeView>;

/** Disputes on these settlements, grouped by settlement id. */
export async function disputesBySettlement(settlementIds: string[]) {
  const rows = await settlementDisputesRepo(tenantScope()).forSettlements(settlementIds);
  const out = new Map<string, DisputeView[]>();
  for (const r of rows) out.set(r.settlementId, [...(out.get(r.settlementId) ?? []), disputeView(r)]);
  return out;
}

/**
 * Raise a dispute on an APPROVED settlement (from the transporter portal, or
 * by staff on the transporter's behalf). Refused while another is open.
 */
export async function raiseApprovedDispute(
  input: { tenantId: string; settlementId: string; reason: string; transporterId?: string; memberId?: string | null; staffUserId?: string | null },
  now = new Date(),
) {
  const repo = settlementDisputesRepo(tenantScope());
  const s = await repo.settlement(input.settlementId, input.transporterId);
  if (!s) throw new DomainError(404, "not_found", "Settlement not found.");
  if (s.status !== "APPROVED") throw new DomainError(409, "invalid_transition", "Only an approved settlement can be disputed this way.");
  if (await repo.openFor(s.id)) throw new DomainError(409, "settlement_dispute_open", "There is already an open dispute on this settlement. Wait for the company to decide it.");
  const row = await prisma.settlementDispute.create({
    data: {
      tenantId: input.tenantId,
      settlementId: s.id,
      transporterId: s.transporterId,
      transportId: s.transportId,
      reason: input.reason.trim(),
      raisedAt: now,
      raisedByMemberId: input.memberId ?? null,
      raisedById: input.staffUserId ?? null,
    },
    select: { id: true, status: true, reason: true, raisedAt: true },
  });
  return { dispute: { ...row, raisedAt: row.raisedAt.toISOString() }, settlement: s };
}

/** Staff decide an open dispute. Accepting posts the adjustment; the next statement shows it. */
export async function decideDispute(actor: TenantActor, disputeId: string, input: DecideDisputeInput, now = new Date()) {
  const repo = settlementDisputesRepo(tenantScope());
  const d = await repo.findById(disputeId);
  if (!d) throw new DomainError(404, "not_found", "Dispute not found.");
  if (d.status !== "OPEN") throw new DomainError(409, "settlement_dispute_closed", "This dispute is already decided.");
  if (input.decision === "accept") {
    await assertApproval({ ...actor }, "settlement.approve", { permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, recordedById: d.raisedById, amount: Math.abs(input.amount) });
  }
  const res = await prisma.settlementDispute.updateMany({
    where: { id: d.id, tenantId: actor.tenantId, status: "OPEN" },
    data: {
      status: input.decision === "accept" ? "ACCEPTED" : "REJECTED",
      decidedAt: now,
      decidedById: actor.userId,
      decisionNote: input.note,
      adjustmentAmount: input.decision === "accept" ? new Prisma.Decimal(input.amount.toFixed(2)) : null,
    },
  });
  if (res.count !== 1) throw new DomainError(409, "settlement_dispute_closed", "This dispute is already decided.");
  if (input.decision === "accept") await postSettlementDisputeQuietly(actor.tenantId, d.id);
  const after = await repo.findById(d.id);
  return { before: d, dispute: disputeView(after!) };
}

/** Staff who decide disputes: owners and people with fleet payments rights. */
export async function tellDisputeStaff(tenantId: string, title: string, body: string) {
  try {
    const users = await prisma.tenantUser.findMany({
      where: { tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { fleetPermissions: { has: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key } }] },
      select: { id: true },
    });
    if (users.length) await notifyInApp({ tenantId, module: "FLEET", title, body, userIds: users.map((u) => u.id) });
  } catch (err) {
    logger.warn({ err, tenantId }, "settlement_dispute_notice_failed");
  }
}

/** Accepted adjustments for one transporter, as statement entries and balance figures. */
export async function acceptedAdjustments(tenantId: string, transporterId: string, range: { gte?: Date; lt?: Date }) {
  return prisma.settlementDispute.findMany({
    where: { tenantId, transporterId, status: "ACCEPTED", decidedAt: range },
    select: { id: true, transportId: true, decidedAt: true, adjustmentAmount: true, decisionNote: true },
    orderBy: { decidedAt: "asc" },
  });
}
