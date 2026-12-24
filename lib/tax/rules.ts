import type { TaxAppliesTo, TaxKind } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { roundMoney, toDecimal, type DecimalInput, type Money } from "@/lib/shared/money";
import { addDays, assertBusinessDate, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";

/**
 * FIN-011 (US-16.2): VAT and WHT rules per workspace and per product or
 * service. A rule is a rate for (kind, applies to, item); an item of null
 * covers everything, and a rule for the exact item wins over it. Rates are
 * versioned by date: a new rule for the same key ends the open one the day
 * before it starts, so past invoices and payments keep the rate they used.
 *
 *   VAT  · SALES      charged on client invoice lines (fuel is VAT-exempt today, D-63)
 *   WHT  · SALES      what a client is expected to withhold when paying our invoices
 *   WHT  · PURCHASES  withheld from supplier payments and owed to NRS
 *
 * Worker-safe: no next/* imports.
 */

/** Fuel products and the services a workspace may sell or buy. */
export const PRODUCT_ITEMS = ["PMS", "AGO", "DPK", "LPG"] as const;
export const SERVICE_ITEMS = ["HAULAGE", "LUBRICANTS", "SERVICES"] as const;
export const TAX_ITEM_CODES = [...PRODUCT_ITEMS, ...SERVICE_ITEMS] as const;
export type TaxItemCode = (typeof TAX_ITEM_CODES)[number];

export const ITEM_LABEL: Record<TaxItemCode, string> = {
  PMS: "PMS (petrol)", AGO: "AGO (diesel)", DPK: "DPK (kerosene)", LPG: "LPG (gas)",
  HAULAGE: "Haulage and transport", LUBRICANTS: "Lubricants", SERVICES: "Other services",
};

export type RuleLike = {
  id: string;
  kind: TaxKind;
  appliesTo: TaxAppliesTo;
  itemCode: string | null;
  ratePercent: DecimalInput;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  active: boolean;
};

/** Is the rule in force on `day` (YYYY-MM-DD)? Pure. */
export function ruleInForce(rule: Pick<RuleLike, "active" | "effectiveFrom" | "effectiveTo">, day: string): boolean {
  if (!rule.active) return false;
  if (fromDbDate(rule.effectiveFrom) > day) return false;
  return !rule.effectiveTo || fromDbDate(rule.effectiveTo) >= day;
}

/** The rule for an item on a day: the exact item first, then the catch-all. Pure. */
export function pickRule<R extends RuleLike>(rules: readonly R[], q: { kind: TaxKind; appliesTo: TaxAppliesTo; itemCode?: string | null; day: string }): R | null {
  const live = rules.filter((r) => r.kind === q.kind && r.appliesTo === q.appliesTo && ruleInForce(r, q.day));
  const latest = (list: R[]) => list.sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null;
  if (q.itemCode) {
    const exact = latest(live.filter((r) => r.itemCode === q.itemCode));
    if (exact) return exact;
  }
  return latest(live.filter((r) => r.itemCode === null));
}

/** Tax on a base at a percent rate, rounded to kobo. Pure. */
export function taxOn(base: DecimalInput, ratePercent: DecimalInput): Money {
  return roundMoney(toDecimal(base).mul(toDecimal(ratePercent)).div(100));
}

export const RULE_SELECT = {
  id: true, kind: true, appliesTo: true, itemCode: true, name: true, ratePercent: true,
  effectiveFrom: true, effectiveTo: true, active: true, createdAt: true,
} as const;

export async function listTaxRules(tenantId: string) {
  return prisma.taxRule.findMany({ where: { tenantId }, select: RULE_SELECT, orderBy: [{ kind: "asc" }, { appliesTo: "asc" }, { itemCode: "asc" }, { effectiveFrom: "desc" }] });
}

/** Active rules of one kind and side, for lookups in a loop (one query). */
export async function loadRules(tenantId: string, kind: TaxKind, appliesTo: TaxAppliesTo) {
  return prisma.taxRule.findMany({ where: { tenantId, kind, appliesTo, active: true }, select: RULE_SELECT });
}

export type NewTaxRule = { kind: TaxKind; appliesTo: TaxAppliesTo; itemCode: TaxItemCode | null; name: string; ratePercent: number; effectiveFrom: string };

/**
 * Add a rule. An open rule for the same key that started earlier is ended
 * the day before; one that starts on or after the new date is a conflict.
 */
export async function createTaxRule(tenantId: string, input: NewTaxRule, actorId: string) {
  if (input.kind === "VAT" && input.appliesTo === "PURCHASES") {
    throw new DomainError(400, "tax_rule_unsupported", "Input VAT on purchases isn't tracked yet. Add VAT rules for sales only.");
  }
  if (!(input.ratePercent >= 0 && input.ratePercent <= 100)) throw new DomainError(400, "validation_error", "The rate must be between 0 and 100 percent.");
  const from: BusinessDate = assertBusinessDate(input.effectiveFrom);
  return prisma.$transaction(async (tx) => {
    const same = await tx.taxRule.findMany({
      where: { tenantId, kind: input.kind, appliesTo: input.appliesTo, itemCode: input.itemCode, active: true },
      select: { id: true, effectiveFrom: true, effectiveTo: true },
    });
    for (const r of same) {
      const start = fromDbDate(r.effectiveFrom);
      const end = r.effectiveTo ? fromDbDate(r.effectiveTo) : null;
      if (end && end < from) continue;
      if (start >= from) throw new DomainError(409, "tax_rule_overlap", `A rule for this item already starts on ${start}. Deactivate it first, or start the new rate later.`);
      await tx.taxRule.update({ where: { id: r.id }, data: { effectiveTo: toDbDate(addDays(from, -1)) } });
    }
    return tx.taxRule.create({
      data: {
        tenantId, kind: input.kind, appliesTo: input.appliesTo, itemCode: input.itemCode, name: input.name.trim(),
        ratePercent: input.ratePercent.toFixed(2), effectiveFrom: toDbDate(from), createdById: actorId,
      },
      select: RULE_SELECT,
    });
  });
}

/** Switch a rule off (it stops applying to new invoices and payments; recorded tax keeps its rate). */
export async function setTaxRuleActive(tenantId: string, id: string, active: boolean) {
  const rule = await prisma.taxRule.findFirst({ where: { id, tenantId }, select: { id: true } });
  if (!rule) throw new DomainError(404, "not_found", "Tax rule not found.");
  return prisma.taxRule.update({ where: { id }, data: { active }, select: RULE_SELECT });
}

// ── Tax profile ─────────────────────────────────────────────────────────────

/** nrsBusinessId / nrsServiceId: this taxpayer's NRS identity for the live transport (empty = the deployment defaults). */
export type TaxProfile = { tin: string | null; vatNumber: string | null; eInvoiceEnabled: boolean; eInvoiceProvider: string; nrsBusinessId: string | null; nrsServiceId: string | null };
export const DEFAULT_TAX_PROFILE: TaxProfile = { tin: null, vatNumber: null, eInvoiceEnabled: false, eInvoiceProvider: "stub", nrsBusinessId: null, nrsServiceId: null };
const PROFILE_SELECT = { tin: true, vatNumber: true, eInvoiceEnabled: true, eInvoiceProvider: true, nrsBusinessId: true, nrsServiceId: true } as const;

export async function getTaxProfile(tenantId: string): Promise<TaxProfile> {
  const p = await prisma.tenantTaxProfile.findUnique({ where: { tenantId }, select: PROFILE_SELECT });
  return p ?? DEFAULT_TAX_PROFILE;
}

export async function saveTaxProfile(tenantId: string, patch: Partial<TaxProfile>, actorId: string) {
  const before = await getTaxProfile(tenantId);
  const next = { ...before, ...patch };
  if (next.eInvoiceEnabled && !next.tin) throw new DomainError(400, "tax_tin_required", "Enter the business TIN before turning e-invoicing on.");
  const saved = await prisma.tenantTaxProfile.upsert({
    where: { tenantId },
    create: { tenantId, ...next, updatedById: actorId },
    update: { ...patch, updatedById: actorId },
    select: PROFILE_SELECT,
  });
  return { before, after: saved };
}
