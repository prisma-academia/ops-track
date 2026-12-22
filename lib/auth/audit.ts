import { prisma } from "@/lib/db/client";
import type { ActorType } from "@/lib/generated/prisma/enums";
import type { Prisma } from "@/lib/generated/prisma/client";
import { clientIpFrom } from "@/lib/net/client-ip";

export type AuditInput = {
  actorType: ActorType;
  actorId: string | null;
  action: string;
  tenantId: string | null;
  targetType?: string | null;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  module?: "STATION" | "FLEET";
};

export async function audit(input: AuditInput): Promise<void> {
  await prisma.activityLog.create({
    data: {
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      action: input.action,
      tenantId: input.tenantId,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      beforeJson: input.before !== undefined ? (input.before as Prisma.InputJsonValue) : undefined,
      afterJson: input.after !== undefined ? (input.after as Prisma.InputJsonValue) : undefined,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
      ...(input.module ? { module: input.module } : {}),
    },
  });
}

export function requestMeta(req: Request): { ip: string | null; userAgent: string | null } {
  const ua = req.headers.get("user-agent");
  // SEC-018: trusted-proxy aware; the left-most XFF entry is client-forgeable.
  return { ip: clientIpFrom(req.headers), userAgent: ua };
}
