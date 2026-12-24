import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import type { PriceChangeSource, ProductType } from "@/lib/generated/prisma/client";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { findPriceAt } from "./current-price";
import { assertNotOwnRecord } from "@/lib/auth/approvals";

/**
 * PRC-001 (L16): the single write path for selling prices.
 *
 *   propose → approved (writes PriceControl) | rejected | cancelled
 *
 * A change applies at once when made by the owner, or by a price admin
 * within the policy's allowed deviation from the current price. Anything
 * else waits for a second person with price rights (never the proposer;
 * the owner may approve their own). An approved change whose time is still
 * ahead is "scheduled"; it becomes effective by itself because readers ask
 * for the latest PriceControl at or before now. No back-dating beyond the
 * policy window unless owner. Approving late never back-dates: a change
 * whose time passed while it waited takes effect at the approval.
 */

type Db = Pick<typeof prisma, "priceChange" | "priceControl">;

export type PriceItem = { stationId: string; productType: ProductType; pricePerLiter: number };
export type ProposeInput = { items: PriceItem[]; effectiveFrom?: Date | null; reason?: string | null; source?: PriceChangeSource; now?: Date };

export const isPriceAdmin = (actor: TenantActor) => actor.isOwner || actor.permissions.has(PERMISSIONS.TENANT_PRICES_WRITE.key);

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function proposePrices(actor: TenantActor, input: ProposeInput, db: Db = prisma) {
  const now = input.now ?? new Date();
  const policy = await getTenantPolicy(actor.tenantId, now);
  let effectiveFrom = input.effectiveFrom ?? now;
  if (Number.isNaN(effectiveFrom.getTime())) throw new DomainError(400, "validation_error", "The effective time is not a valid date.");
  const earliest = new Date(now.getTime() - policy.pricing.backdateHours * 3_600_000);
  if (effectiveFrom < earliest && !actor.isOwner) {
    throw new DomainError(403, "backdate_not_allowed", `A price can be dated at most ${policy.pricing.backdateHours} hour${policy.pricing.backdateHours === 1 ? "" : "s"} back. Ask the owner to record an older change.`);
  }
  if (effectiveFrom > now && effectiveFrom.getTime() - now.getTime() < 60_000) effectiveFrom = now;
  const batchId = input.items.length > 1 ? crypto.randomUUID() : null;
  const out = [];
  for (const item of input.items) {
    if (!(item.pricePerLiter > 0)) throw new DomainError(400, "invalid_price", "Prices must be above zero.");
    const current = await findPriceAt(db, { tenantId: actor.tenantId, stationId: item.stationId, productType: item.productType, at: effectiveFrom });
    const deviation = current ? round2(((item.pricePerLiter - current.pricePerLiter) / current.pricePerLiter) * 100) : null;
    const auto = actor.isOwner || (isPriceAdmin(actor) && (deviation === null ? true : Math.abs(deviation) <= policy.pricing.autoApprovePct));
    const change = await db.priceChange.create({
      data: {
        tenantId: actor.tenantId,
        stationId: item.stationId,
        productType: item.productType,
        pricePerLiter: item.pricePerLiter,
        previousPrice: current?.pricePerLiter ?? null,
        deviationPct: deviation,
        effectiveFrom,
        source: input.source ?? "PRICE_CONTROL",
        batchId,
        reason: input.reason?.trim() || null,
        proposedById: actor.userId,
      },
    });
    out.push(auto ? await applyChange(db, change.id, actor.userId, now, null) : change);
  }
  return out;
}

async function applyChange(db: Db, id: string, deciderId: string, now: Date, note: string | null) {
  const change = await db.priceChange.findUniqueOrThrow({ where: { id } });
  const effectiveFrom = change.effectiveFrom < now && change.proposedById !== deciderId ? now : change.effectiveFrom;
  const control = await db.priceControl.create({
    data: { tenantId: change.tenantId, stationId: change.stationId, productType: change.productType, pricePerLiter: change.pricePerLiter, effectiveFrom },
  });
  return db.priceChange.update({
    where: { id },
    data: { status: "APPROVED", decidedById: deciderId, decidedAt: now, decisionNote: note, effectiveFrom, priceControlId: control.id },
  });
}

export async function decidePriceChange(actor: TenantActor, id: string, action: "approve" | "reject" | "cancel", note?: string | null, db: Db = prisma, now = new Date()) {
  const change = await db.priceChange.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!change) throw new DomainError(404, "not_found", "Price change not found.");
  if (change.status !== "PROPOSED") throw new DomainError(409, "invalid_transition", "This price change has already been decided.");
  if (action === "cancel") {
    if (change.proposedById !== actor.userId && !actor.isOwner) throw new DomainError(403, "forbidden", "Only the person who proposed it can withdraw it.");
    return db.priceChange.update({ where: { id }, data: { status: "CANCELLED", decidedById: actor.userId, decidedAt: now, decisionNote: note?.trim() || null } });
  }
  if (!isPriceAdmin(actor)) throw new DomainError(403, "forbidden", "You need price rights to decide price changes.");
  // ID-002: maker ≠ checker from the approvals table (owner self-approval follows the tenant policy).
  await assertNotOwnRecord(actor, "price.approve", change.proposedById);
  if (action === "reject") {
    if (!note?.trim()) throw new DomainError(400, "reason_required", "Say why the price change is rejected.");
    return db.priceChange.update({ where: { id }, data: { status: "REJECTED", decidedById: actor.userId, decidedAt: now, decisionNote: note.trim() } });
  }
  return applyChange(db, id, actor.userId, now, note?.trim() || null);
}

/** For flows that carry a price (session open, legacy dip): apply it or refuse, never leave it half-done. */
export async function setPriceInline(actor: TenantActor, item: PriceItem, source: PriceChangeSource, db: Db) {
  const [change] = await proposePrices(actor, { items: [item], source }, db);
  if (change.status !== "APPROVED") {
    throw new DomainError(409, "price_needs_approval", `₦${item.pricePerLiter.toLocaleString("en-NG")}/L for ${item.productType} is a big change from the current price, so it needs a second person's approval. It has been proposed; the current price stays until then.`);
  }
  return change;
}

/** Display state: approved changes are scheduled, effective or superseded. */
export function priceChangeState(c: { status: string; effectiveFrom: Date }, latestEffectiveFrom: Date | null, now = new Date()) {
  if (c.status !== "APPROVED") return c.status;
  if (c.effectiveFrom > now) return "SCHEDULED";
  return latestEffectiveFrom && latestEffectiveFrom > c.effectiveFrom ? "SUPERSEDED" : "EFFECTIVE";
}
