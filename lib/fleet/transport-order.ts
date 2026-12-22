import { DomainError } from "@/lib/api/domain-error";
import type { Prisma } from "@/lib/generated/prisma/client";

type OrderWithTransports = {
  litersOrdered: Prisma.Decimal | number | string;
  /** FLT-001: present on real rows (include returns all scalars); optional for stubs. */
  status?: string;
  transports: { litersCarried: Prisma.Decimal | number | string }[];
};

type OrderLookupClient = {
  order: {
    findUnique(args: {
      where: { id: string; tenantId: string };
      include: {
        transports: {
          where: {
            status: { not: "CANCELLED" };
            id?: { not: string };
          };
          select: { litersCarried: true };
        };
      };
    }): Promise<OrderWithTransports | null>;
  };
};

export function validateOrderDispatchCapacity(
  order: OrderWithTransports,
  newLiters: number
): void {
  const existingLiters = order.transports.reduce(
    (sum, t) => sum + Number(t.litersCarried),
    0
  );
  if (existingLiters + newLiters > Number(order.litersOrdered)) {
    const left = Math.max(0, Number(order.litersOrdered) - existingLiters);
    throw new DomainError(409, "order_overlifted", `This order has ${left.toLocaleString("en-NG")} L left to lift; the trips would carry ${newLiters.toLocaleString("en-NG")} L.`);
  }
}

export async function assertOrderLinkCapacity(
  tx: OrderLookupClient,
  tenantId: string,
  orderId: string,
  litersToAdd: number,
  excludeTransportId?: string
) {
  const order = await tx.order.findUnique({
    where: { id: orderId, tenantId },
    include: {
      transports: {
        where: {
          status: { not: "CANCELLED" },
          ...(excludeTransportId ? { id: { not: excludeTransportId } } : {}),
        },
        select: { litersCarried: true },
      },
    },
  });

  if (!order) {
    throw new DomainError(404, "not_found", "Order not found.");
  }
  // FLT-001: no trips on orders that aren't open.
  if (order.status === "CANCELLED" || order.status === "REJECTED" || order.status === "DRAFT") {
    throw new DomainError(409, "order_not_open", `This order is ${order.status.toLowerCase()}; trips can't be added to it.`);
  }

  validateOrderDispatchCapacity(order, litersToAdd);
  return order;
}

/** Bridge extended Prisma clients to {@link OrderLookupClient}. */
export function asOrderLookupClient(
  client: unknown
): OrderLookupClient {
  return client as OrderLookupClient;
}
