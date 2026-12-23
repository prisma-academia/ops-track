import { prisma } from "@/lib/db/client";
import { hasPermission, PERMISSIONS, type PlatformActor } from "@/lib/auth/permissions";

/**
 * CON-003 / CON-004: the console's ⌘K search. Workspaces by name, address
 * (slug) or id; invoices by number (billing:read); support tickets by number
 * or subject. Each group only for staff who may open it. No e-mails or phone
 * numbers are searched or returned (todov1/22 §2.4). Platform context.
 */
const TAKE = 6;

export type ConsoleSearchResult = {
  tenants: { id: string; name: string; slug: string; status: string }[];
  invoices: { id: string; number: string; status: string; tenantId: string; tenantName: string | null }[];
  tickets: { id: string; number: number; subject: string; status: string }[];
};

export async function consoleSearch(actor: PlatformActor, raw: string): Promise<ConsoleSearchResult> {
  const q = raw.trim().slice(0, 80);
  const empty: ConsoleSearchResult = { tenants: [], invoices: [], tickets: [] };
  if (q.length < 2) return empty;
  const canTenants = hasPermission(actor, PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const canBilling = hasPermission(actor, PERMISSIONS.PLATFORM_BILLING_READ.key);
  const ticketNo = /^#?\d{1,9}$/.test(q) ? Number(q.replace("#", "")) : null;

  const [tenants, invoices, tickets] = await Promise.all([
    canTenants
      ? prisma.tenant.findMany({
          where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { slug: { contains: q.toLowerCase() } }, { id: q }] },
          select: { id: true, name: true, slug: true, status: true },
          orderBy: { name: "asc" },
          take: TAKE,
        })
      : [],
    canBilling && /\d/.test(q)
      ? prisma.billingInvoice.findMany({
          where: { number: { contains: q.toUpperCase() } },
          select: { id: true, number: true, status: true, tenantId: true, tenant: { select: { name: true } } },
          orderBy: { issuedAt: "desc" },
          take: TAKE,
        })
      : [],
    canTenants
      ? prisma.supportTicket.findMany({
          where: ticketNo !== null ? { number: ticketNo } : { subject: { contains: q, mode: "insensitive" } },
          select: { id: true, number: true, subject: true, status: true },
          orderBy: { lastMessageAt: "desc" },
          take: TAKE,
        })
      : [],
  ]);
  return {
    tenants,
    invoices: invoices.map((i) => ({ id: i.id, number: i.number ?? "", status: i.status, tenantId: i.tenantId, tenantName: i.tenant?.name ?? null })),
    tickets,
  };
}
