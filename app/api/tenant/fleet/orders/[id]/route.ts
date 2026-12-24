import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { upsertSupplierByName } from "@/lib/fleet/suppliers";
import { assertManualOrderChange, syncOrderStatus } from "@/lib/fleet/order-status";
import { assertOrderNotClosed } from "@/lib/fleet/order-closed";

const UpdateOrderSchema = z.object({
  status: z.enum(["DRAFT", "PENDING", "CONFIRMED", "ASSIGNED", "IN_TRANSIT", "DELIVERED", "COMPLETED", "CANCELLED", "REJECTED"]).optional(),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]).optional(),
  litersOrdered: z.number().positive().optional(),
  supplier: z.string().optional().nullable(),
  supplierId: z.string().optional().nullable(),
  sourceDepot: z.string().optional().nullable(),
  pricePerLitre: z.number().min(0).optional(),
  loadingCostPerLitre: z.number().min(0).optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_ORDERS_WRITE.key, "FLEET");
    const { id } = await params;
    const body = UpdateOrderSchema.parse(await request.json());
    const meta = requestMeta(request);

    const existing = await prisma.order.findUnique({
      where: { id, tenantId: actor.tenantId },
    });

    if (!existing) {
      return new Response("Order not found", { status: 404 });
    }

    // FLT-001: a Closed order (settled, last activity in a closed month) can't be edited.
    await assertOrderNotClosed(actor.tenantId, existing.id);
    // FLT-001: status follows trips and payments; terms lock once work starts.
    const liveTrips = await prisma.transport.count({ where: { orderId: id, status: { not: "CANCELLED" } } });
    assertManualOrderChange(
      { status: existing.status, liveTrips, paid: Number(existing.paymentPaid) },
      {
        status: body.status,
        touchesTerms:
          (body.litersOrdered !== undefined && body.litersOrdered !== Number(existing.litersOrdered)) ||
          (body.productType !== undefined && body.productType !== existing.productType) ||
          (body.pricePerLitre !== undefined && body.pricePerLitre !== Number(existing.pricePerLitre)),
      },
    );

    let newReference = existing.reference;
    if (body.productType && body.productType !== existing.productType && existing.reference) {
      newReference = existing.reference.replace(`-${existing.productType}-`, `-${body.productType}-`);
    }

    const order = await prisma.$transaction(async (tx) => {
      let supplierId =
        body.supplierId !== undefined ? body.supplierId : existing.supplierId;
      let supplierName =
        body.supplier !== undefined ? body.supplier : existing.supplier;

      if (body.supplierId) {
        const supplier = await tx.supplier.findFirst({
          where: { id: body.supplierId, tenantId: actor.tenantId },
        });
        if (supplier) {
          supplierId = supplier.id;
          supplierName = supplier.name;
        }
      } else if (body.supplier !== undefined && body.supplier) {
        const supplier = await upsertSupplierByName(
          tx,
          actor.tenantId,
          body.supplier,
        );
        supplierId = supplier?.id ?? null;
        supplierName = supplier?.name ?? body.supplier;
      }

      return tx.order.update({
        where: { id },
        data: {
          ...(body.status && { status: body.status }),
          ...(body.productType && { productType: body.productType }),
          ...(newReference !== existing.reference && { reference: newReference }),
          ...(body.litersOrdered && { litersOrdered: body.litersOrdered }),
          ...(body.supplier !== undefined || body.supplierId !== undefined
            ? { supplier: supplierName, supplierId }
            : {}),
          ...(body.sourceDepot !== undefined && { sourceDepot: body.sourceDepot }),
          ...(body.pricePerLitre !== undefined && { pricePerLitre: body.pricePerLitre }),
          ...(body.loadingCostPerLitre !== undefined && {
            loadingCostPerLitre: body.loadingCostPerLitre,
          }),
        },
      });
    });

    const derived = await syncOrderStatus(order.id);
    if (derived && derived !== order.status) order.status = derived;

    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "order.update",
      tenantId: actor.tenantId,
      targetType: "Order",
      targetId: order.id,
      before: { status: existing.status, productType: existing.productType, liters: existing.litersOrdered.toString() } as object,
      after: { status: order.status, productType: order.productType, liters: order.litersOrdered.toString() } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ order });
  } catch (e) {
    return handleError(e);
  }
}
