import { prisma } from "@/lib/db/client";
import { fleetExpenseLedgerWhere } from "@/lib/finance/fleet-ledger";

/**
 * The fleet ledger tabs (client payments, expenses, transports), newest
 * first and cursor paged. Moved out of the route files unchanged (ARCH-003).
 */
type Page = { cursor: string | null; take: number };
const paged = ({ cursor, take }: Page) => ({ take, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });

export async function listFleetDeliveryPayments(tenantId: string, opts: Page & { customerId: string | null }) {
  return prisma.transaction.findMany({
    where: {
      tenantId,
      category: "CLIENT_PAYMENT",
      ...(opts.customerId ? { delivery: { customerId: opts.customerId } } : {}),
    },
    orderBy: { createdAt: "desc" },
    ...paged(opts),
    include: {
      delivery: {
        include: { customer: true, station: true },
      },
    },
  });
}

export async function listFleetExpenseLedger(tenantId: string, opts: Page) {
  return prisma.transaction.findMany({
    where: fleetExpenseLedgerWhere({ tenantId }),
    orderBy: { createdAt: "desc" },
    ...paged(opts),
    include: {
      transporter: true,
      truck: true,
      order: true,
    },
  });
}

export async function listFleetTransportLedger(tenantId: string, opts: Page & { transporterId: string | null }) {
  return prisma.transport.findMany({
    where: {
      tenantId,
      ...(opts.transporterId ? { transporterId: opts.transporterId } : {}),
    },
    orderBy: { createdAt: "desc" },
    ...paged(opts),
    include: {
      transporter: true,
      driver: true,
      order: true,
    },
  });
}
