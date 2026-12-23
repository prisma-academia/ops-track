import { prisma } from "@/lib/db/client";

/**
 * SS-004 (W10): the go-live checklist, worked out from what the workspace
 * already has, so it ticks itself as the owner sets things up and needs no
 * state of its own.
 */
export type OnboardingStep = { key: string; title: string; hint: string; href: string; done: boolean };

export async function onboardingSteps(tenantId: string, module: "STATION" | "FLEET"): Promise<OnboardingStep[]> {
  const where = { tenantId };
  if (module === "STATION") {
    const [stations, tanks, nozzles, prices, banks, staff, policy, days] = await Promise.all([
      prisma.station.count({ where }),
      prisma.tank.count({ where }),
      prisma.nozzle.count({ where }),
      prisma.priceControl.count({ where }),
      prisma.bankAccount.count({ where: { ...where, scope: "STATION" } }),
      prisma.tenantUser.count({ where: { ...where, isOwner: false } }),
      prisma.tenantPolicy.count({ where }),
      prisma.stationDay.count({ where: { ...where, status: { in: ["SUBMITTED", "UNDER_REVIEW", "APPROVED", "LOCKED"] } } }),
    ]);
    return [
      { key: "stations", title: "Add your stations", hint: "Name, address and the products each one sells.", href: "/admin/station/stations/new", done: stations > 0 },
      { key: "tanks", title: "Add tanks to each station", hint: "Capacity and product, so dips and stock add up.", href: "/admin/station/stations", done: tanks > 0 },
      { key: "pumps", title: "Add pumps and nozzles", hint: "Needed for meter readings and shifts.", href: "/admin/station/stations", done: nozzles > 0 },
      { key: "prices", title: "Set your selling prices", hint: "Per product and station; staff can't open sessions without them.", href: "/admin/station/prices/update", done: prices > 0 },
      { key: "bank", title: "Add a station bank account", hint: "Where POS, transfers and lodgements land.", href: "/admin/station/bank-accounts", done: banks > 0 },
      { key: "staff", title: "Invite your staff", hint: "Managers, cashiers and attendants, each with their own login.", href: "/admin/station/users/new", done: staff > 0 },
      { key: "policy", title: "Review your operating policies", hint: "Tolerances, approval limits and lock windows.", href: "/admin/workspace/settings?tab=policies", done: policy > 0 },
      { key: "first-day", title: "Submit your first station day", hint: "Close the day with tenders; it goes to review.", href: "/admin/station/stations", done: days > 0 },
    ];
  }
  const [trucks, drivers, transporters, banks, staff, transports] = await Promise.all([
    prisma.truck.count({ where }),
    prisma.driver.count({ where }),
    prisma.transporter.count({ where }),
    prisma.bankAccount.count({ where: { ...where, scope: "FLEET" } }),
    prisma.tenantUser.count({ where: { ...where, isOwner: false } }),
    prisma.transport.count({ where }),
  ]);
  return [
    { key: "trucks", title: "Add your trucks", hint: "Plate, capacity and compartments.", href: "/admin/trucks", done: trucks > 0 },
    { key: "drivers", title: "Add drivers", hint: "With licence expiry so dispatch checks work.", href: "/admin/drivers/new", done: drivers > 0 },
    { key: "transporters", title: "Add transporters", hint: "Third-party haulers you hire, if any.", href: "/admin/transporters", done: transporters > 0 },
    { key: "bank", title: "Add a fleet bank account", hint: "For freight income and payouts.", href: "/admin/bank-accounts", done: banks > 0 },
    { key: "staff", title: "Invite your team", hint: "Dispatchers, accountants and managers.", href: "/admin/users/new", done: staff > 0 },
    { key: "first-trip", title: "Dispatch your first trip", hint: "Loading ticket to delivery, with transit loss checked.", href: "/admin/transports", done: transports > 0 },
  ];
}
