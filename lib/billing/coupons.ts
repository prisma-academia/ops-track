import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { Tx } from "./activation";
import type { LineInput } from "./invoice-builder";
import { koboJson, ZERO } from "./money";
import { COUPON_INVOICE_KINDS, couponDiscountKobo, couponInputProblem, describeCoupon, normalizeCouponCode, periodsFor, type CouponInput } from "./coupon-rules";

/**
 * CON-004: coupons. A coupon is platform catalogue data (code, % or fixed
 * naira off, duration, limits); a redemption ties one coupon to one
 * workspace. The discount is a DISCOUNT line on period invoices
 * (SUBSCRIPTION and RENEWAL; prorations are not discounted). Periods used are
 * counted from the non-void invoices that reference the redemption, so an
 * invoice voided before payment gives its period back and nothing has to be
 * written while an invoice is issued.
 */

async function usedPeriods(db: Tx | typeof prisma, redemptionId: string): Promise<number> {
  return db.billingInvoice.count({
    where: { couponRedemptionId: redemptionId, status: { not: "VOID" }, kind: { in: [...COUPON_INVOICE_KINDS] } },
  });
}

/** The workspace's redemption that can still discount an invoice, if any. */
export async function liveRedemption(db: Tx | typeof prisma, tenantId: string) {
  const rows = await db.billingCouponRedemption.findMany({
    where: { tenantId, endedAt: null },
    include: { coupon: true },
    orderBy: { createdAt: "asc" },
  });
  for (const r of rows) {
    const used = await usedPeriods(db, r.id);
    if (r.periods === null || used < r.periods) return { ...r, used };
  }
  return null;
}

/**
 * Called by issueInvoiceTx: the DISCOUNT line for this invoice, or null.
 * Plan-restricted coupons only discount invoices for one of their plans.
 */
export async function couponLineForInvoice(
  tx: Tx,
  input: { tenantId: string; kind: string; planVersionId?: string | null; lines: LineInput[] },
): Promise<{ redemptionId: string; line: LineInput } | null> {
  if (!(COUPON_INVOICE_KINDS as readonly string[]).includes(input.kind)) return null;
  const r = await liveRedemption(tx, input.tenantId);
  if (!r) return null;
  if (r.coupon.planCodes.length) {
    if (!input.planVersionId) return null;
    const v = await tx.billingPlanVersion.findUnique({ where: { id: input.planVersionId }, select: { plan: { select: { code: true } } } });
    if (!v || !r.coupon.planCodes.includes(v.plan.code)) return null;
  }
  const base = input.lines.reduce((a, l) => a + l.unitKobo * BigInt(l.quantity), ZERO);
  const off = couponDiscountKobo(r.coupon, base);
  if (off <= ZERO) return null;
  return { redemptionId: r.id, line: { kind: "DISCOUNT", description: describeCoupon(r.coupon), quantity: 1, unitKobo: -off } };
}

// ---------------------------------------------------------------- console

function couponJson(c: {
  id: string;
  code: string;
  name: string;
  percentOffBps: number | null;
  amountOffKobo: bigint | null;
  duration: string;
  durationPeriods: number | null;
  maxRedemptions: number | null;
  redeemBy: Date | null;
  planCodes: string[];
  status: string;
  createdAt: Date;
}, redemptions: number) {
  return {
    id: c.id,
    code: c.code,
    name: c.name,
    percentOffBps: c.percentOffBps,
    amountOffKobo: koboJson(c.amountOffKobo),
    duration: c.duration,
    durationPeriods: c.durationPeriods,
    maxRedemptions: c.maxRedemptions,
    redeemBy: c.redeemBy?.toISOString() ?? null,
    planCodes: c.planCodes,
    status: c.status,
    redemptions,
    createdAt: c.createdAt.toISOString(),
  };
}

export async function listCoupons() {
  const rows = await prisma.billingCoupon.findMany({ orderBy: { createdAt: "desc" }, include: { _count: { select: { redemptions: true } } } });
  return rows.map((c) => couponJson(c, c._count.redemptions));
}

export async function createCoupon(input: CouponInput, createdById: string, now = new Date()) {
  const problem = couponInputProblem(input, now);
  if (problem) throw new DomainError(400, "invalid_coupon", problem);
  const code = normalizeCouponCode(input.code);
  const planCodes = [...new Set((input.planCodes ?? []).map((p) => p.trim()).filter(Boolean))];
  if (planCodes.length) {
    const found = await prisma.billingPlan.count({ where: { code: { in: planCodes } } });
    if (found !== planCodes.length) throw new DomainError(400, "invalid_coupon", "One of the plans does not exist.");
  }
  const exists = await prisma.billingCoupon.findUnique({ where: { code }, select: { id: true } });
  if (exists) throw new DomainError(409, "coupon_exists", `A coupon with code ${code} already exists.`);
  const c = await prisma.billingCoupon.create({
    data: {
      code,
      name: input.name.trim(),
      percentOffBps: input.percentOffBps ?? null,
      amountOffKobo: input.amountOffKobo ?? null,
      duration: input.duration,
      durationPeriods: input.duration === "REPEATING" ? input.durationPeriods! : null,
      maxRedemptions: input.maxRedemptions ?? null,
      redeemBy: input.redeemBy ?? null,
      planCodes,
      createdById,
    },
  });
  return couponJson(c, 0);
}

/** Archive stops new redemptions; workspaces that already have it keep it. */
export async function setCouponStatus(id: string, status: "ACTIVE" | "ARCHIVED") {
  const c = await prisma.billingCoupon.findUnique({ where: { id } });
  if (!c) throw new DomainError(404, "not_found", "Coupon not found.");
  const updated = await prisma.billingCoupon.update({ where: { id }, data: { status } });
  return { before: { status: c.status }, after: { status: updated.status, code: updated.code } };
}

/**
 * Apply a coupon to a workspace (console "grant coupon"). One live coupon per
 * workspace; a coupon is redeemed at most once per workspace. The coupon row
 * is locked so max redemptions cannot be overrun by two staff at once.
 */
export async function grantCoupon(tenantId: string, rawCode: string, createdById: string, now = new Date()) {
  return prisma.$transaction((tx) => grantCouponTx(tx, tenantId, rawCode, createdById, now));
}

/** CON-004: the coupon lookup a grant starts from (to decide whether it needs four-eyes approval). */
export async function couponByCode(rawCode: string) {
  const coupon = await prisma.billingCoupon.findUnique({ where: { code: normalizeCouponCode(rawCode) } });
  if (!coupon) throw new DomainError(404, "not_found", `No coupon with code ${normalizeCouponCode(rawCode)}.`);
  return coupon;
}

/** The grant inside a caller transaction (the four-eyes approval runs it in its own). */
export async function grantCouponTx(tx: Tx, tenantId: string, rawCode: string, createdById: string, now = new Date()) {
  const code = normalizeCouponCode(rawCode);
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const coupon = await tx.billingCoupon.findUnique({ where: { code } });
  if (!coupon) throw new DomainError(404, "not_found", `No coupon with code ${code}.`);
  // Row lock for the redemption count below.
  await tx.billingCoupon.update({ where: { id: coupon.id }, data: { updatedAt: now } });
  if (coupon.status !== "ACTIVE") throw new DomainError(409, "coupon_not_available", "This coupon is archived.");
  if (coupon.redeemBy && coupon.redeemBy <= now) throw new DomainError(409, "coupon_not_available", "This coupon has expired.");
  if (coupon.maxRedemptions !== null) {
    const n = await tx.billingCouponRedemption.count({ where: { couponId: coupon.id } });
    if (n >= coupon.maxRedemptions) throw new DomainError(409, "coupon_not_available", "This coupon has been used the maximum number of times.");
  }
  const already = await tx.billingCouponRedemption.findUnique({ where: { couponId_tenantId: { couponId: coupon.id, tenantId } } });
  if (already) throw new DomainError(409, "coupon_already_applied", "This workspace has already used this coupon.");
  const live = await liveRedemption(tx, tenantId);
  if (live) throw new DomainError(409, "coupon_already_applied", `Coupon ${live.coupon.code} is still active on this workspace; remove it first.`);
  const r = await tx.billingCouponRedemption.create({
    data: { tenantId, couponId: coupon.id, periods: periodsFor(coupon.duration, coupon.durationPeriods), createdById },
  });
  return { id: r.id, code: coupon.code, periods: r.periods };
}

/** Stop the workspace's live coupon (invoices already issued keep their discount). */
export async function endCoupon(tenantId: string, reason: string, now = new Date()) {
  const live = await liveRedemption(prisma, tenantId);
  if (!live) throw new DomainError(409, "no_active_coupon", "This workspace has no active coupon.");
  await prisma.billingCouponRedemption.update({ where: { id: live.id }, data: { endedAt: now, endedReason: reason } });
  return { id: live.id, code: live.coupon.code, used: live.used, periods: live.periods };
}

/** For the console's workspace view. */
export async function tenantCoupons(tenantId: string) {
  const rows = await prisma.billingCouponRedemption.findMany({ where: { tenantId }, include: { coupon: true }, orderBy: { createdAt: "desc" } });
  const live = await liveRedemption(prisma, tenantId);
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      code: r.coupon.code,
      name: r.coupon.name,
      periods: r.periods,
      used: await usedPeriods(prisma, r.id),
      live: live?.id === r.id,
      endedAt: r.endedAt?.toISOString() ?? null,
      endedReason: r.endedReason,
      createdAt: r.createdAt.toISOString(),
    })),
  );
}
