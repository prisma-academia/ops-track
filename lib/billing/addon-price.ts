import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { parseItems, type Tx } from "./activation";
import { enqueueBillingNotice } from "./comms";
import { koboJson } from "./money";

/**
 * Q6 (owner decision 2026-12-24, BIL-013): when an add-on price goes up,
 * every workspace that holds the add-on is e-mailed (and gets an in-app
 * notice) and keeps paying the old price for 30 days. New subscribers pay the
 * new price at once. A price cut applies to everyone at once.
 *
 * Billing is per period: an invoice for a period that starts before the
 * notice ends is charged at the old price (renewals, mid-period changes).
 * With several rises pending, the lock that ends first sets the price, so each
 * step of a double rise still gets its own 30 days.
 */
export const ADDON_PRICE_NOTICE_DAYS = 30;
const DAY = 86_400_000;

type Db = Tx | typeof prisma;

/** Pure: the price a subscriber pays for one add-on at `at`. Exported for tests. */
export function lockedUnitPrice(current: bigint, locks: ReadonlyArray<{ unitPriceKobo: bigint; lockedUntil: Date }>, at: Date): bigint {
  const live = locks.filter((l) => l.lockedUntil > at).sort((a, b) => a.lockedUntil.getTime() - b.lockedUntil.getTime());
  const first = live[0];
  if (!first) return current;
  // A later price cut below the old price wins.
  return first.unitPriceKobo < current ? first.unitPriceKobo : current;
}

/** The unit price per add-on id for this workspace at `at` (old price while a notice runs). */
export async function addonUnitPrices(
  db: Db,
  tenantId: string,
  addons: ReadonlyArray<{ id: string; unitPriceKobo: bigint }>,
  at: Date,
): Promise<Map<string, bigint>> {
  const out = new Map(addons.map((a) => [a.id, a.unitPriceKobo]));
  if (!addons.length) return out;
  const locks = await db.billingAddonPriceLock.findMany({
    where: { tenantId, addonId: { in: addons.map((a) => a.id) }, lockedUntil: { gt: at } },
    select: { addonId: true, unitPriceKobo: true, lockedUntil: true },
  });
  if (!locks.length) return out;
  for (const a of addons) {
    out.set(a.id, lockedUnitPrice(a.unitPriceKobo, locks.filter((l) => l.addonId === a.id), at));
  }
  return out;
}

/** Pure: does a stored add-on set ([{addonId, quantity}]) hold `addonId`? Exported for tests. */
export function itemSetHolds(raw: unknown, addonId: string): boolean {
  return (parseItems(raw) ?? []).some((i) => i.addonId === addonId && i.quantity > 0);
}

/**
 * Q6 follow-up: every workspace that will pay for this add-on. Besides the
 * current subscription items (subscription not CANCELLED), that is a scheduled
 * downgrade that keeps it (`scheduledChange.items`) and an unpaid open invoice
 * whose add-on set includes it (`itemsJson`, which replaces the items when
 * paid). Each such workspace gets the notice and the 30-day lock.
 */
export async function addonHolderTenantIds(db: Db, addonId: string): Promise<string[]> {
  const [items, scheduled, openInvoices] = await Promise.all([
    db.billingSubscriptionItem.findMany({
      where: { addonId, quantity: { gt: 0 }, subscription: { status: { not: "CANCELLED" } } },
      select: { tenantId: true },
      distinct: ["tenantId"],
    }),
    db.billingSubscription.findMany({
      where: { status: { not: "CANCELLED" } },
      select: { tenantId: true, scheduledChange: true },
    }),
    db.billingInvoice.findMany({
      where: { status: { in: ["OPEN", "PARTIALLY_PAID"] } },
      select: { tenantId: true, itemsJson: true },
    }),
  ]);
  const ids = new Set(items.map((i) => i.tenantId));
  for (const s of scheduled) {
    const change = s.scheduledChange as { items?: unknown } | null;
    if (change && itemSetHolds(change.items, addonId)) ids.add(s.tenantId);
  }
  for (const inv of openInvoices) if (itemSetHolds(inv.itemsJson, addonId)) ids.add(inv.tenantId);
  return [...ids];
}

type PricedSubscription = {
  tenantId: string;
  planVersion: { priceKobo: bigint };
  items: ReadonlyArray<{ addonId: string; quantity: number; addon: { unitPriceKobo: bigint } }>;
};

/**
 * Q6 follow-up: console MRR and the revenue report value add-ons at the price
 * each workspace actually pays now (the locked old price while a notice runs).
 * Returns the recurring price per billing period (plan + add-ons, VAT
 * excluded) of each subscription, in the same order. One query for all locks.
 */
export async function recurringPerPeriod(db: Db, subs: ReadonlyArray<PricedSubscription>, at = new Date()): Promise<bigint[]> {
  const tenantIds = [...new Set(subs.filter((s) => s.items.length).map((s) => s.tenantId))];
  const locks = tenantIds.length
    ? await db.billingAddonPriceLock.findMany({
        where: { tenantId: { in: tenantIds }, lockedUntil: { gt: at } },
        select: { tenantId: true, addonId: true, unitPriceKobo: true, lockedUntil: true },
      })
    : [];
  const byKey = new Map<string, Array<{ unitPriceKobo: bigint; lockedUntil: Date }>>();
  for (const l of locks) {
    const k = `${l.tenantId}:${l.addonId}`;
    const list = byKey.get(k) ?? [];
    list.push(l);
    byKey.set(k, list);
  }
  return subs.map((s) =>
    s.items.reduce((sum, i) => {
      const held = byKey.get(`${s.tenantId}:${i.addonId}`);
      const unit = held ? lockedUnitPrice(i.addon.unitPriceKobo, held, at) : i.addon.unitPriceKobo;
      return sum + unit * BigInt(i.quantity);
    }, s.planVersion.priceKobo),
  );
}

export type AddonPriceChangeResult ={ raised: boolean; subscribersNotified: number; effectiveAt: string | null };

/**
 * Console: set an add-on's price. A rise records a price change, gives every
 * current holder (items, a scheduled downgrade or an unpaid open invoice that
 * includes it) a 30-day lock at the old price and queues one notice per
 * workspace (outbox, same transaction). Statuses other than CANCELLED count
 * as holders, so a past-due or suspended workspace is told too.
 */
export async function changeAddonPrice(addonId: string, newPriceKobo: bigint, actorId: string | null, now = new Date()): Promise<AddonPriceChangeResult> {
  return prisma.$transaction(async (tx) => {
    const addon = await tx.billingAddon.findUnique({ where: { id: addonId } });
    if (!addon) throw new DomainError(404, "not_found", "Add-on not found.");
    // Lock the add-on row so two rises at once queue in order.
    await tx.billingAddon.update({ where: { id: addon.id }, data: { updatedAt: now } });
    const oldPriceKobo = addon.unitPriceKobo;
    if (newPriceKobo <= oldPriceKobo) {
      await tx.billingAddon.update({ where: { id: addon.id }, data: { unitPriceKobo: newPriceKobo } });
      return { raised: false, subscribersNotified: 0, effectiveAt: null };
    }
    const effectiveAt = new Date(now.getTime() + ADDON_PRICE_NOTICE_DAYS * DAY);
    const holders = (await addonHolderTenantIds(tx, addon.id)).map((tenantId) => ({ tenantId }));
    const change = await tx.billingAddonPriceChange.create({
      data: { addonId: addon.id, oldPriceKobo, newPriceKobo, effectiveAt, subscribersNotified: holders.length, createdById: actorId },
    });
    if (holders.length) {
      await tx.billingAddonPriceLock.createMany({
        data: holders.map((h) => ({ tenantId: h.tenantId, addonId: addon.id, priceChangeId: change.id, unitPriceKobo: oldPriceKobo, lockedUntil: effectiveAt })),
        skipDuplicates: true,
      });
      for (const h of holders) {
        await enqueueBillingNotice(
          tx,
          h.tenantId,
          "addon_price_change",
          { planName: addon.name, amountKobo: newPriceKobo, date: effectiveAt },
          `addon_price_change:${change.id}:${h.tenantId}`,
        );
      }
    }
    await tx.billingAddon.update({ where: { id: addon.id }, data: { unitPriceKobo: newPriceKobo } });
    return { raised: true, subscribersNotified: holders.length, effectiveAt: effectiveAt.toISOString() };
  });
}

/** Owner Billing page: the add-on price rises still in their notice period for this workspace. */
export async function pendingAddonPriceRises(tenantId: string, now = new Date()) {
  const locks = await prisma.billingAddonPriceLock.findMany({
    where: { tenantId, lockedUntil: { gt: now } },
    orderBy: { lockedUntil: "asc" },
    select: { unitPriceKobo: true, lockedUntil: true, addon: { select: { code: true, name: true } }, priceChange: { select: { newPriceKobo: true } } },
  });
  return locks.map((l) => ({
    addonCode: l.addon.code,
    addonName: l.addon.name,
    currentPriceKobo: koboJson(l.unitPriceKobo),
    newPriceKobo: koboJson(l.priceChange.newPriceKobo),
    effectiveAt: l.lockedUntil.toISOString(),
  }));
}

/** Console: the latest price changes of each add-on (newest first). */
export async function recentAddonPriceChanges(limit = 20) {
  const rows = await prisma.billingAddonPriceChange.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, oldPriceKobo: true, newPriceKobo: true, effectiveAt: true, subscribersNotified: true, createdAt: true, addon: { select: { code: true, name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    addonCode: r.addon.code,
    addonName: r.addon.name,
    oldPriceKobo: koboJson(r.oldPriceKobo),
    newPriceKobo: koboJson(r.newPriceKobo),
    effectiveAt: r.effectiveAt.toISOString(),
    subscribersNotified: r.subscribersNotified,
    createdAt: r.createdAt.toISOString(),
  }));
}
