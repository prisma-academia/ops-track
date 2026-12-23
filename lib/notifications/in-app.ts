import { prisma } from "@/lib/db/client";
import type { AppModule } from "@/lib/generated/prisma/client";
import { publishInboxChanged } from "./live";

/** A system notice in the in-app inbox of the given tenant users (no sender, so it counts as an alert). */
export async function notifyInApp(input: { tenantId: string; module: AppModule; title: string; body: string; userIds: string[]; now?: Date }) {
  const userIds = [...new Set(input.userIds)];
  if (!userIds.length) return null;
  const now = input.now ?? new Date();
  const message = await prisma.$transaction(async (tx) => {
    const message = await tx.notificationMessage.create({
      data: {
        tenantId: input.tenantId,
        module: input.module,
        title: input.title,
        body: input.body,
        channels: ["IN_APP"],
        audienceType: "USERS",
        audienceIds: userIds,
        audienceActorType: "TENANT_USER",
        createdById: null,
        status: "SENT",
        sentAt: now,
      },
    });
    await tx.notificationDelivery.createMany({
      data: userIds.map((userId) => ({ tenantId: input.tenantId, messageId: message.id, userId, actorType: "TENANT_USER" as const, channel: "IN_APP" as const, status: "SENT" as const, sentAt: now })),
    });
    return message;
  });
  // NOT-006: live inbox badges.
  void publishInboxChanged(input.tenantId, userIds);
  return message;
}
