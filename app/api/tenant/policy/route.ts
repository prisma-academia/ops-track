import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, AuthError } from "@/lib/auth/guards";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { getTenantPolicy, PolicySchema, resolvePolicy, saveTenantPolicy } from "@/lib/tenant/policy";
import { assertModeChange } from "@/lib/station/measurement-mode";

/** TEN-003: the policy in force, plus recent versions. */
export async function GET() {
  try {
    const actor = await requireTenantActor();
    const [current, history] = await Promise.all([
      getTenantPolicy(actor.tenantId),
      prisma.tenantPolicy.findMany({
        where: { tenantId: actor.tenantId },
        orderBy: { version: "desc" },
        take: 20,
        select: { version: true, effectiveFrom: true, note: true, createdAt: true, createdById: true, policy: true },
      }),
    ]);
    const authors = await prisma.tenantUser.findMany({
      where: { tenantId: actor.tenantId, id: { in: history.map((h) => h.createdById).filter((x): x is string => !!x) } },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    const name = new Map(authors.map((a) => [a.id, [a.firstName, a.lastName].filter(Boolean).join(" ") || a.email]));
    return ok({
      current,
      history: history.map((h) => ({ ...h, policy: resolvePolicy(h.policy), by: h.createdById ? (name.get(h.createdById) ?? "Former user") : "System" })),
    });
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({ policy: PolicySchema, note: z.string().trim().max(200).optional().nullable(), modeOverrideReason: z.string().trim().max(500).optional().nullable() });

/** Owners only: save a new version, in force immediately. */
export async function PUT(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    if (!actor.isOwner) throw new AuthError(403, "Only the account owner can change operating policies.");
    const body = Body.parse(await request.json());
    const before = await getTenantPolicy(actor.tenantId);
    // Q31: changing approval limits needs a fresh code.
    const a = before.approvals as Record<string, unknown>;
    const b = body.policy.approvals as Record<string, unknown>;
    if ([...new Set([...Object.keys(a), ...Object.keys(b)])].some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))) await requireTenantStepUp(actor.userId);
    // STN-010: the measurement mode moves one step at a time, forward only on dual-run evidence (or an owner's reason).
    const gate = await assertModeChange({ tenantId: actor.tenantId, from: before.measurementMode, to: body.policy.measurementMode, isOwner: actor.isOwner, overrideReason: body.modeOverrideReason });
    const note = gate.overridden ? [body.note, `Measurement mode override: ${body.modeOverrideReason}`].filter(Boolean).join(" · ").slice(0, 200) : body.note;
    // STN-010: per-station modes change only through /policy/measurement-mode (each step is checked there).
    const policy = { ...body.policy, stationModes: before.stationModes };
    const row = await saveTenantPolicy({ tenantId: actor.tenantId, policy, createdById: actor.userId, note });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tenant.policy.update",
      tenantId: actor.tenantId,
      targetType: "TenantPolicy",
      targetId: row.id,
      before,
      after: { version: row.version, ...policy },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ version: row.version, policy });
  } catch (e) {
    return handleError(e);
  }
}
