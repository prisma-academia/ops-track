import { audit, requestMeta } from "@/lib/auth/audit";
import type { PlatformActor } from "@/lib/auth/permissions";

export async function auditBilling(request: Request, actor: PlatformActor, action: string, target: { type: string; id?: string; tenantId?: string | null }, after?: unknown) {
  const meta = requestMeta(request);
  await audit({
    actorType: "PLATFORM_USER",
    actorId: actor.userId,
    tenantId: target.tenantId ?? null,
    action,
    targetType: target.type,
    targetId: target.id ?? null,
    after: after === undefined ? undefined : JSON.parse(JSON.stringify(after, (_k, v) => (typeof v === "bigint" ? v.toString() : v))),
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
}
