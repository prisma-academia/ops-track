import { prisma } from "@/lib/db/client";
import type { ImportEntity } from "@/lib/onboarding/imports";

/**
 * PLAT-003 (US-17.1): the go-live checklist. Each step is worked out from
 * what is actually set up, so it can't drift from reality; a step may be
 * skipped (kept in the tenant's settings) and resumed later.
 */
export const STEPS = [
  { key: "organisation", title: "Organisation", href: "/admin/workspace/settings", module: null },
  { key: "stations", title: "Stations", href: "/admin/station/stations", module: "STATION", imports: ["stations"] },
  { key: "tanks", title: "Tanks", href: "/admin/station/stations", module: "STATION", imports: ["tanks"] },
  { key: "pumps", title: "Pumps and nozzles", href: "/admin/station/stations", module: "STATION", imports: ["pumps"] },
  { key: "staff", title: "Staff and roles", href: "/admin/fleet/users", module: null },
  { key: "prices", title: "Selling prices", href: "/admin/station/prices", module: "STATION" },
  { key: "bank_accounts", title: "Bank accounts", href: "/admin/station/bank-accounts", module: "STATION" },
  { key: "fleet", title: "Transporters, trucks and drivers", href: "/admin/fleet/transporters", module: "FLEET", imports: ["transporters", "trucks", "drivers"] },
  { key: "opening_balances", title: "Opening balances", href: "/admin/station/opening-balances", module: "STATION" },
  { key: "first_day", title: "First station day submitted", href: "/admin/station", module: "STATION" },
] as const satisfies readonly { key: string; title: string; href: string; module: "STATION" | "FLEET" | null; imports?: readonly ImportEntity[] }[];
export type StepKey = (typeof STEPS)[number]["key"];

type Settings = { onboarding?: { skipped?: string[] } };

export async function onboardingChecklist(tenantId: string) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { activeModules: true, settingsJson: true, ledgerCutoverDate: true } });
  const [orgs, stations, tanks, nozzles, staff, prices, banks, trucks, days] = await Promise.all([
    prisma.organization.count({ where: { tenantId } }),
    prisma.station.count({ where: { tenantId } }),
    prisma.tank.count({ where: { tenantId } }),
    prisma.nozzle.count({ where: { tenantId } }),
    prisma.tenantUser.count({ where: { tenantId, isOwner: false } }),
    prisma.priceControl.count({ where: { tenantId } }),
    prisma.stationBankAccount.count({ where: { tenantId } }),
    prisma.truck.count({ where: { tenantId } }),
    prisma.stationDay.count({ where: { tenantId, status: { in: ["SUBMITTED", "APPROVED", "LOCKED"] } } }),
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
  };
  const counts: Partial<Record<StepKey, number>> = { stations, tanks, pumps: nozzles, staff, prices, bank_accounts: banks, fleet: trucks };
  const skipped = new Set(((tenant.settingsJson ?? {}) as Settings).onboarding?.skipped ?? []);
  const modules = new Set<string>(tenant.activeModules);
  const steps = STEPS.filter((s) => !s.module || modules.has(s.module)).map((s) => ({
    key: s.key,
    title: s.title,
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
