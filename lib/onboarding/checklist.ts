import { prisma } from "@/lib/db/client";
import type { ImportEntity } from "@/lib/onboarding/imports";

/**
 * PLAT-003 (US-17.1): the go-live checklist. Each step is worked out from
 * what is actually set up, so it can't drift from reality; a step may be
 * skipped (kept in the tenant's settings) and resumed later.
 *
 * This is the one checklist: the dashboard "Get set up" card (SS-004,
 * lib/tenant/onboarding.ts) reads the same steps, filtered to its module.
 */
export const STEPS = [
  { key: "organisation", title: "Organisation", hint: "Your company name, address and logo.", href: "/admin/workspace/settings", module: null },
  { key: "stations", title: "Stations", hint: "Name, address and the products each one sells.", href: "/admin/station/stations", module: "STATION", imports: ["stations"] },
  { key: "tanks", title: "Tanks", hint: "Capacity and product, so dips and stock add up.", href: "/admin/station/stations", module: "STATION", imports: ["tanks"] },
  { key: "pumps", title: "Pumps and nozzles", hint: "Needed for meter readings and shifts.", href: "/admin/station/stations", module: "STATION", imports: ["pumps"] },
  { key: "staff", title: "Staff and roles", hint: "Each person with their own login and role.", href: "/admin/fleet/users", module: null },
  { key: "prices", title: "Selling prices", hint: "Per product and station; staff can't open sessions without them.", href: "/admin/station/prices", module: "STATION" },
  { key: "bank_accounts", title: "Bank accounts", hint: "Where POS, transfers and lodgements land.", href: "/admin/station/bank-accounts", module: "STATION" },
  { key: "fleet", title: "Transporters, trucks and drivers", hint: "Plate, capacity and compartments; drivers with licence expiry.", href: "/admin/fleet/transporters", module: "FLEET", imports: ["transporters", "trucks", "drivers"] },
  { key: "opening_balances", title: "Opening balances", hint: "What customers and suppliers owe, and stock on the go-live day.", href: "/admin/station/opening-balances", module: "STATION" },
  { key: "first_day", title: "First station day submitted", hint: "Close the day with tenders; it goes to review.", href: "/admin/station", module: "STATION" },
  // PLAT-003: merged in from the SS-004 dashboard checklist.
  { key: "policies", title: "Operating policies", hint: "Tolerances, approval limits and lock windows.", href: "/admin/workspace/settings?tab=policies", module: null },
  { key: "first_trip", title: "First trip dispatched", hint: "Loading ticket to delivery, with transit loss checked.", href: "/admin/fleet/transports", module: "FLEET" },
] as const satisfies readonly { key: string; title: string; hint: string; href: string; module: "STATION" | "FLEET" | null; imports?: readonly ImportEntity[] }[];
export type StepKey = (typeof STEPS)[number]["key"];

type Settings = { onboarding?: { skipped?: string[] } };

export async function onboardingChecklist(tenantId: string) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { activeModules: true, settingsJson: true, ledgerCutoverDate: true } });
  const [orgs, stations, tanks, nozzles, staff, prices, banks, trucks, days, policies, trips] = await Promise.all([
    prisma.organization.count({ where: { tenantId } }),
    prisma.station.count({ where: { tenantId } }),
    prisma.tank.count({ where: { tenantId } }),
    prisma.nozzle.count({ where: { tenantId } }),
    prisma.tenantUser.count({ where: { tenantId, isOwner: false } }),
    prisma.priceControl.count({ where: { tenantId } }),
    prisma.stationBankAccount.count({ where: { tenantId } }),
    prisma.truck.count({ where: { tenantId } }),
    prisma.stationDay.count({ where: { tenantId, status: { in: ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "LOCKED"] } } }),
    prisma.tenantPolicy.count({ where: { tenantId } }),
    prisma.transport.count({ where: { tenantId } }),
  ]);
  const done: Record<StepKey, boolean> = {
    organisation: orgs > 0,
    stations: stations > 0,
    tanks: tanks > 0,
    pumps: nozzles > 0,
    staff: staff > 0,
    prices: prices > 0,
    bank_accounts: banks > 0,
    fleet: trucks > 0,
    opening_balances: !!tenant.ledgerCutoverDate,
    first_day: days > 0,
    policies: policies > 0,
    first_trip: trips > 0,
  };
  const counts: Partial<Record<StepKey, number>> = { stations, tanks, pumps: nozzles, staff, prices, bank_accounts: banks, fleet: trucks };
  const skipped = new Set(((tenant.settingsJson ?? {}) as Settings).onboarding?.skipped ?? []);
  const modules = new Set<string>(tenant.activeModules);
  const steps = STEPS.filter((s) => !s.module || modules.has(s.module)).map((s) => ({
    key: s.key,
    title: s.title,
    hint: s.hint,
    module: s.module,
    // Staff live in the station area when the tenant runs stations, else in fleet.
    href: s.key === "staff" && modules.has("STATION") ? "/admin/station/users" : s.href,
    imports: ("imports" in s ? [...s.imports] : []) as ImportEntity[],
    status: done[s.key] ? ("done" as const) : skipped.has(s.key) ? ("skipped" as const) : ("todo" as const),
    count: counts[s.key] ?? null,
  }));
  const finished = steps.filter((s) => s.status !== "todo").length;
  return { steps, modules: [...modules], progress: { finished, total: steps.length, percent: Math.round((finished / steps.length) * 100) }, next: steps.find((s) => s.status === "todo") ?? null };
}

/** Skip a step for now, or bring it back. */
export async function setStepSkipped(tenantId: string, key: StepKey, skipped: boolean) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { settingsJson: true } });
  const settings = ((tenant.settingsJson ?? {}) as Settings & Record<string, unknown>);
  const list = new Set(settings.onboarding?.skipped ?? []);
  if (skipped) list.add(key); else list.delete(key);
  await prisma.tenant.update({ where: { id: tenantId }, data: { settingsJson: { ...settings, onboarding: { ...(settings.onboarding ?? {}), skipped: [...list] } } } });
}
