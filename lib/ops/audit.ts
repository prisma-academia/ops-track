import { audit, requestMeta } from "@/lib/auth/audit";
import type { PlatformActor } from "@/lib/auth/permissions";

/** CON-011: every console operations action lands in the platform audit log. */
export async function auditOps(
  request: Request,
  actor: PlatformActor,
  action: string,
  target: { type: string; id?: string | null; tenantId?: string | null },
  change: { before?: unknown; after?: unknown } = {},
) {
  const meta = requestMeta(request);
  const json = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x))));
  await audit({
    actorType: "PLATFORM_USER",
    actorId: actor.userId,
    tenantId: target.tenantId ?? null,
    action,
    targetType: target.type,
    targetId: target.id ?? null,
    before: json(change.before),
    after: json(change.after),
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
}
