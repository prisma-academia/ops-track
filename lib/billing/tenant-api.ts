import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { assertTenantOwner, requireTenantActor } from "@/lib/auth/guards";
import type { TenantActor } from "@/lib/auth/permissions";
import { selfServeBillingEnabled, tenantAccess } from "./access";
import { creditBalanceKobo } from "./credit";
import { tenantEntitlements, usageFor } from "./limits";
import { koboJson } from "./money";
import { SYSTEM_PLAN_CODES } from "./subscribe";
import { ownerCouponView } from "./owner-coupon";
import { pendingAddonPriceRises } from "./addon-price";

/** SS-006: billing is owner-only (D-25) and exists only with self-serve on (D-22). */
export async function requireBillingOwner(): Promise<TenantActor> {
  if (!selfServeBillingEnabled()) throw new DomainError(404, "billing_not_enabled", "Online billing is not enabled.");
  const actor = await requireTenantActor();
  assertTenantOwner(actor, "Only the workspace owner can manage billing.");
  return actor;
}

export async function payerFor(actor: TenantActor) {
  const user = await prisma.tenantUser.findUnique({
    where: { id: actor.userId },
    select: { email: true, firstName: true, lastName: true, phone: true },
  });
  if (!user) throw new DomainError(404, "not_found", "User not found.");
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
  return { name: name.slice(0, 100), email: user.email, ...(user.phone ? { phone: user.phone } : {}) };
}

export function invoiceJson(i: {
  id: string;
  number: string | null;
  kind: string;
  status: string;
  currency: string;
  subtotalKobo: bigint;
  vatKobo: bigint;
  totalKobo: bigint;
  amountPaidKobo: bigint;
  periodStart: Date | null;
  periodEnd: Date | null;
  dueAt: Date | null;
  issuedAt: Date | null;
  paidAt: Date | null;
  lines?: Array<{ kind: string; description: string; quantity: number; unitKobo: bigint; amountKobo: bigint }>;
}) {
  return {
    id: i.id,
    number: i.number,
    kind: i.kind,
    status: i.status,
    currency: i.currency,
    subtotalKobo: koboJson(i.subtotalKobo),
    vatKobo: koboJson(i.vatKobo),
    totalKobo: koboJson(i.totalKobo),
    amountPaidKobo: koboJson(i.amountPaidKobo),
    amountDueKobo: koboJson(i.totalKobo - i.amountPaidKobo),
    periodStart: i.periodStart?.toISOString() ?? null,
    periodEnd: i.periodEnd?.toISOString() ?? null,
    dueAt: i.dueAt?.toISOString() ?? null,
    issuedAt: i.issuedAt?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
    ...(i.lines
      ? {
          lines: i.lines.map((l) => ({
            kind: l.kind,
            description: l.description,
            quantity: l.quantity,
            unitKobo: koboJson(l.unitKobo),
            amountKobo: koboJson(l.amountKobo),
          })),
        }
      : {}),
  };
}

export async function billingOverview(tenantId: string) {
  const [sub, decision, credit, invoices, plans, addons, entitlements, coupon, addonPriceRises] = await Promise.all([
    prisma.billingSubscription.findUnique({
      where: { tenantId },
      include: { planVersion: { include: { plan: true } }, items: { include: { addon: true } } },
    }),
    tenantAccess(tenantId),
    creditBalanceKobo(prisma, tenantId),
    prisma.billingInvoice.findMany({ where: { tenantId, status: { not: "DRAFT" } }, orderBy: { createdAt: "desc" }, take: 24 }),
    prisma.billingPlan.findMany({
      where: { status: "ACTIVE", code: { notIn: [...SYSTEM_PLAN_CODES] } },
      orderBy: { sortOrder: "asc" },
      include: { versions: { where: { status: "ACTIVE" }, orderBy: { version: "desc" }, take: 1 } },
    }),
    prisma.billingAddon.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" } }),
    tenantEntitlements(tenantId),
    // CON-004 (follow-up): the coupon running on the workspace, shown on Billing.
    ownerCouponView(tenantId),
    // Q6: add-on price rises announced to this workspace that have not reached it yet.
    pendingAddonPriceRises(tenantId),
  ]);
  const usage = entitlements
    ? {
        stations: await usageFor(tenantId, "stations"),
        trucks: await usageFor(tenantId, "trucks"),
        users: await usageFor(tenantId, "users"),
        clients: await usageFor(tenantId, "clients"),
      }
    : null;
  return {
    subscription: sub
      ? {
          status: sub.status,
          plan: { code: sub.planVersion.plan.code, name: sub.planVersion.plan.name, interval: sub.planVersion.interval, priceKobo: koboJson(sub.planVersion.priceKobo) },
          trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
          currentPeriodStart: sub.currentPeriodStart?.toISOString() ?? null,
          currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
          graceEndsAt: sub.graceEndsAt?.toISOString() ?? null,
          cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          scheduledChange: sub.scheduledChange ?? null,
          addons: sub.items.map((i) => ({ code: i.addon.code, name: i.addon.name, quantity: i.quantity })),
        }
      : null,
    access: decision ? { access: decision.access, banner: decision.banner ?? null, captureUntil: decision.captureUntil?.toISOString() ?? null } : null,
    creditKobo: koboJson(credit),
    coupon,
    addonPriceRises,
    entitlements,
    usage,
    invoices: invoices.map(invoiceJson),
    catalogue: {
      plans: plans
        .filter((p) => p.versions[0])
        .map((p) => ({
          code: p.code,
          name: p.name,
          description: p.description,
          interval: p.versions[0].interval,
          priceKobo: koboJson(p.versions[0].priceKobo),
          entitlements: p.versions[0].entitlements,
        })),
      addons: addons.map((a) => ({ code: a.code, name: a.name, unitPriceKobo: koboJson(a.unitPriceKobo), entitlementKey: a.entitlementKey })),
    },
  };
}
