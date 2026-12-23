import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { hasPermission, PERMISSIONS, type PermissionKey, type TenantActor } from "@/lib/auth/permissions";

/**
 * UX-005 (`todov1/11` §3.4): ⌘K entity search. One query string is matched
 * against the records a person may open: plates, waybill, order and invoice
 * numbers, clients, drivers, stations and exceptions. Each kind is searched
 * only when the tenant runs its module and the person holds the permission
 * the detail page checks; organisation-scoped staff see their own stations.
 *
 * Matching is case-insensitive "contains" with a small cap per kind (the
 * palette shows a handful of each). A trigram index can replace it later
 * without changing this contract.
 */
export const SearchQuery = z.object({ q: z.string().trim().max(80).default("") });

export type SearchKind = "station" | "truck" | "driver" | "order" | "trip" | "waybill" | "client" | "vehicle" | "invoice" | "exception" | "customer";

export type SearchHit = { kind: SearchKind; id: string; title: string; subtitle: string | null; href: string };

const PER_KIND = 5;
const ci = (q: string) => ({ contains: q, mode: "insensitive" as const });
const fullName = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ");

type Source = {
  kind: SearchKind;
  module: "STATION" | "FLEET";
  permission: PermissionKey;
  run: (ctx: { tenantId: string; q: string; orgId: string | null }) => Promise<SearchHit[]>;
};

const SOURCES: Source[] = [
  {
    kind: "station",
    module: "STATION",
    permission: PERMISSIONS.TENANT_STATIONS_READ.key,
    run: async ({ tenantId, q, orgId }) =>
      (
        await prisma.station.findMany({
          where: { tenantId, ...(orgId ? { organizationId: orgId } : {}), OR: [{ name: ci(q) }, { code: ci(q) }, { location: ci(q) }] },
          select: { id: true, name: true, code: true, location: true },
          take: PER_KIND,
          orderBy: { name: "asc" },
        })
      ).map((s) => ({ kind: "station", id: s.id, title: s.name, subtitle: [s.code, s.location].filter(Boolean).join(" · ") || null, href: `/admin/station/stations/${s.id}` })),
  },
  {
    kind: "waybill",
    module: "STATION",
    permission: PERMISSIONS.TENANT_WAYBILLS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.waybill.findMany({
          where: { tenantId, OR: [{ number: ci(q) }, { truckPlate: ci(q) }, { driverName: ci(q) }] },
          select: { id: true, number: true, truckPlate: true, productType: true, dispatchedAt: true },
          take: PER_KIND,
          orderBy: { dispatchedAt: "desc" },
        })
      ).map((w) => ({ kind: "waybill", id: w.id, title: `Waybill ${w.number}`, subtitle: `${w.productType} · ${w.truckPlate} · ${w.dispatchedAt.toISOString().slice(0, 10)}`, href: `/admin/station/waybills/${w.id}` })),
  },
  {
    kind: "client",
    module: "STATION",
    permission: PERMISSIONS.TENANT_CLIENTS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.client.findMany({
          where: { tenantId, OR: [{ companyName: ci(q) }, { firstName: ci(q) }, { lastName: ci(q) }, { email: ci(q) }, { phone: ci(q) }, { rcNumber: ci(q) }] },
          select: { id: true, companyName: true, firstName: true, lastName: true, email: true },
          take: PER_KIND,
          orderBy: { createdAt: "desc" },
        })
      ).map((c) => ({ kind: "client", id: c.id, title: c.companyName || fullName(c.firstName, c.lastName) || c.email, subtitle: c.email, href: `/admin/station/clients/${c.id}` })),
  },
  {
    kind: "vehicle",
    module: "STATION",
    permission: PERMISSIONS.TENANT_CLIENTS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.clientVehicle.findMany({
          where: { tenantId, plateNumber: ci(q) },
          select: { id: true, plateNumber: true, makeModel: true, client: { select: { id: true, companyName: true, firstName: true, lastName: true } } },
          take: PER_KIND,
          orderBy: { plateNumber: "asc" },
        })
      ).map((v) => ({
        kind: "vehicle",
        id: v.id,
        title: v.plateNumber,
        subtitle: [v.makeModel, v.client.companyName || fullName(v.client.firstName, v.client.lastName)].filter(Boolean).join(" · ") || null,
        href: `/admin/station/clients/${v.client.id}`,
      })),
  },
  {
    kind: "invoice",
    module: "STATION",
    permission: PERMISSIONS.TENANT_CLIENTS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.clientInvoice.findMany({
          where: { tenantId, invoiceNumber: ci(q) },
          select: { id: true, invoiceNumber: true, status: true, totalAmount: true, client: { select: { companyName: true, firstName: true, lastName: true } } },
          take: PER_KIND,
          orderBy: { createdAt: "desc" },
        })
      ).map((i) => ({
        kind: "invoice",
        id: i.id,
        title: `Invoice ${i.invoiceNumber}`,
        subtitle: `${i.client.companyName || fullName(i.client.firstName, i.client.lastName)} · ${i.status.replace(/_/g, " ").toLowerCase()}`,
        href: `/admin/finance/invoices/${i.id}`,
      })),
  },
  {
    kind: "exception",
    module: "STATION",
    permission: PERMISSIONS.TENANT_TICKETS_READ.key,
    run: async ({ tenantId, q, orgId }) =>
      (
        await prisma.ticket.findMany({
          where: { tenantId, ...(orgId ? { station: { organizationId: orgId } } : {}), OR: [{ title: ci(q) }, ...(/^[0-9a-f-]{8,}$/i.test(q) ? [{ id: { startsWith: q.toLowerCase() } }] : [])] },
          select: { id: true, title: true, status: true, category: true, station: { select: { name: true } } },
          take: PER_KIND,
          orderBy: { createdAt: "desc" },
        })
      ).map((t) => ({ kind: "exception", id: t.id, title: t.title, subtitle: `${t.station.name} · ${t.status.replace(/_/g, " ").toLowerCase()}`, href: `/admin/station/tickets/${t.id}` })),
  },
  {
    kind: "truck",
    module: "FLEET",
    permission: PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.truck.findMany({
          where: { tenantId, OR: [{ name: ci(q) }, { plateNumber: ci(q) }, { truckNumber: ci(q) }] },
          select: { id: true, name: true, plateNumber: true, transporter: { select: { name: true } } },
          take: PER_KIND,
          orderBy: { name: "asc" },
        })
      ).map((t) => ({ kind: "truck", id: t.id, title: t.plateNumber || t.name, subtitle: [t.plateNumber && t.name !== t.plateNumber ? t.name : null, t.transporter.name].filter(Boolean).join(" · ") || null, href: `/admin/fleet/trucks/${t.id}` })),
  },
  {
    kind: "driver",
    module: "FLEET",
    permission: PERMISSIONS.TENANT_FLEET_DRIVERS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.driver.findMany({
          where: { tenantId, OR: [{ firstName: ci(q) }, { lastName: ci(q) }, { phone: ci(q) }, { licenseNumber: ci(q) }] },
          select: { id: true, firstName: true, lastName: true, phone: true },
          take: PER_KIND,
          orderBy: { firstName: "asc" },
        })
      ).map((d) => ({ kind: "driver", id: d.id, title: fullName(d.firstName, d.lastName), subtitle: d.phone, href: `/admin/fleet/drivers/${d.id}` })),
  },
  {
    kind: "order",
    module: "FLEET",
    permission: PERMISSIONS.TENANT_FLEET_ORDERS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.order.findMany({
          where: { tenantId, OR: [{ reference: ci(q) }, { supplier: ci(q) }, ...(/^[0-9a-f-]{8,}$/i.test(q) ? [{ id: { startsWith: q.toLowerCase() } }] : [])] },
          select: { id: true, reference: true, productType: true, litersOrdered: true, status: true },
          take: PER_KIND,
          orderBy: { createdAt: "desc" },
        })
      ).map((o) => ({ kind: "order", id: o.id, title: `Order ${o.reference ?? o.id.slice(0, 8)}`, subtitle: `${o.productType} · ${Number(o.litersOrdered).toLocaleString("en-NG")} L · ${o.status.toLowerCase()}`, href: `/admin/fleet/orders/${o.id}` })),
  },
  {
    kind: "trip",
    module: "FLEET",
    permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.transport.findMany({
          where: {
            tenantId,
            OR: [
              { oneTimeTruckPlate: ci(q) },
              { destination: ci(q) },
              { truck: { OR: [{ plateNumber: ci(q) }, { name: ci(q) }] } },
              ...(/^[0-9a-f-]{8,}$/i.test(q) ? [{ id: { startsWith: q.toLowerCase() } }] : []),
            ],
          },
          select: { id: true, destination: true, status: true, oneTimeTruckPlate: true, truck: { select: { plateNumber: true, name: true } }, createdAt: true },
          take: PER_KIND,
          orderBy: { createdAt: "desc" },
        })
      ).map((t) => ({
        kind: "trip",
        id: t.id,
        title: `Trip to ${t.destination}`,
        subtitle: `${t.truck?.plateNumber || t.truck?.name || t.oneTimeTruckPlate || "No truck"} · ${t.status.replace(/_/g, " ").toLowerCase()} · ${t.createdAt.toISOString().slice(0, 10)}`,
        href: `/admin/fleet/transports/${t.id}`,
      })),
  },
  {
    kind: "customer",
    module: "FLEET",
    permission: PERMISSIONS.TENANT_FLEET_CUSTOMERS_READ.key,
    run: async ({ tenantId, q }) =>
      (
        await prisma.customer.findMany({
          where: { tenantId, OR: [{ name: ci(q) }, { email: ci(q) }, { phone: ci(q) }, { contactPerson: ci(q) }] },
          select: { id: true, name: true, contactPerson: true },
          take: PER_KIND,
          orderBy: { name: "asc" },
        })
      ).map((c) => ({ kind: "customer", id: c.id, title: c.name, subtitle: c.contactPerson, href: `/admin/fleet/customers/${c.id}` })),
  },
];

/** UX-005: quick actions ("New expense", "Record receipt", "Open day at …"), gated like their pages. */
export type SearchAction = { id: string; title: string; href: string; keywords: string };

const ACTIONS: (SearchAction & { module: "STATION" | "FLEET"; permission: PermissionKey })[] = [
  { id: "new-expense", title: "New expense", href: "/admin/finance/expenses", keywords: "add record spend cost", module: "STATION", permission: PERMISSIONS.TENANT_EXPENSES_WRITE.key },
  { id: "record-receipt", title: "Record receipt (waybill)", href: "/admin/station/waybills/create", keywords: "waybill delivery discharge truck arrival", module: "STATION", permission: PERMISSIONS.TENANT_WAYBILLS_WRITE.key },
  { id: "dispense", title: "Dispense to a client", href: "/admin/station/clients/dispense", keywords: "fill fuel vehicle pump", module: "STATION", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key },
  { id: "new-client", title: "New client account", href: "/admin/station/clients/new", keywords: "add customer fuel account", module: "STATION", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  { id: "change-price", title: "Change pump price", href: "/admin/station/prices", keywords: "price control broadcast", module: "STATION", permission: PERMISSIONS.TENANT_PRICES_WRITE.key },
  { id: "new-order", title: "New fleet order", href: "/admin/fleet/orders/new", keywords: "purchase product supplier", module: "FLEET", permission: PERMISSIONS.TENANT_FLEET_ORDERS_WRITE.key },
  { id: "dispatch", title: "Dispatch a trip", href: "/admin/fleet/dispatch", keywords: "transport truck driver load", module: "FLEET", permission: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key },
];

export function searchActions(actor: TenantActor): SearchAction[] {
  return ACTIONS.filter((a) => actor.activeModules.includes(a.module) && hasPermission(actor, a.permission)).map(({ id, title, href, keywords }) => ({ id, title, href, keywords }));
}

/** The kinds this person may search (module switched on and the detail page's permission held). */
export function searchableKinds(actor: TenantActor): SearchKind[] {
  return SOURCES.filter((s) => actor.activeModules.includes(s.module) && hasPermission(actor, s.permission)).map((s) => s.kind);
}

export async function searchEntities(actor: TenantActor, q: string): Promise<{ q: string; hits: SearchHit[]; actions: SearchAction[] }> {
  const query = q.trim();
  const actions = searchActions(actor);
  if (query.length < 2) return { q: query, hits: [], actions };
  const allowed = new Set(searchableKinds(actor));
  const ctx = { tenantId: actor.tenantId, q: query, orgId: actor.organizationId };
  const results = await Promise.all(SOURCES.filter((s) => allowed.has(s.kind)).map((s) => s.run(ctx)));
  const hits = results.flat();
  // "Open day at Kano Rd": a station match becomes an action for people who run station days.
  if (actor.activeModules.includes("STATION") && hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)) {
    for (const h of hits) {
      if (h.kind === "station") actions.push({ id: `open-day:${h.id}`, title: `Open day at ${h.title}`, href: h.href, keywords: `open day station ${h.title} ${query}` });
    }
  }
  return { q: query, hits, actions };
}
