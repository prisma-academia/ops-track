import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";

/** PRC-001: tell the people who can approve prices that changes are waiting. Best-effort. */
export async function notifyPriceApprovers(tenantId: string, proposerId: string, count: number) {
  try {
    const approvers = await prisma.tenantUser.findMany({
      where: { tenantId, status: "ACTIVE", id: { not: proposerId }, OR: [{ isOwner: true }, { stationPermissions: { has: PERMISSIONS.TENANT_PRICES_WRITE.key } }] },
      select: { id: true },
    });
    await notifyInApp({
      tenantId,
      module: "STATION",
      title: count === 1 ? "A price change needs approval" : `${count} price changes need approval`,
      body: "A proposed selling price is waiting for a second person. Open Price Control to approve or reject it.",
      userIds: approvers.map((a) => a.id),
    });
  } catch (err) {
    console.error("[prices] approver notice failed", err);
  }
}
