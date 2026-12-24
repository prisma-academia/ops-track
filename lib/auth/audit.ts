import { prisma } from "@/lib/db/client";
import type { ActorType } from "@/lib/generated/prisma/enums";
import type { Prisma } from "@/lib/generated/prisma/client";
import { clientIpFrom } from "@/lib/net/client-ip";
import { getContext } from "@/lib/db/tenant-context";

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
  /** ID-008: the support session this row belongs to (taken from the request context when not given). */
  impersonationId?: string | null;
};

export async function audit(input: AuditInput): Promise<void> {
  // ID-008 (`10` §2.5): in a support ("view as") session the row names the
  // staff member (PLATFORM_USER) and the log; the user viewed as is kept too.
  const imp = getContext()?.impersonation;
  const asSupport = imp && input.actorType === "TENANT_USER";
  const after = asSupport
    ? { ...(input.after && typeof input.after === "object" && !Array.isArray(input.after) ? input.after : input.after !== undefined ? { value: input.after } : {}), impersonating: input.actorId }
    : input.after;
  await prisma.activityLog.create({
    data: {
      actorType: asSupport ? "PLATFORM_USER" : input.actorType,
      actorId: asSupport ? imp.platformUserId : (input.actorId ?? null),
      impersonationId: input.impersonationId ?? imp?.id ?? null,
      action: input.action,
      tenantId: input.tenantId,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      beforeJson: input.before !== undefined ? (input.before as Prisma.InputJsonValue) : undefined,
      afterJson: after !== undefined ? (after as Prisma.InputJsonValue) : undefined,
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
