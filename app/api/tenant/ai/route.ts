import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { audit, requestMeta } from "@/lib/auth/audit";
import { assertTenantOwner, requireTenantActor } from "@/lib/auth/guards";
import { DomainError } from "@/lib/api/errors";
import { aiSettingsView, MAX_MONTHLY_BUDGET_USD } from "@/lib/ai/tenant-api";

export const dynamic = "force-dynamic";

/** AI-002: the owner's AI settings — off until the owner accepts the data notice and turns it on. */
export async function GET() {
  try {
    const actor = await requireTenantActor();
    assertTenantOwner(actor, "Only the workspace owner can manage AI settings.");
    return ok(await aiSettingsView(actor.tenantId));
  } catch (err) {
    return handleError(err);
  }
}

const Body = z.strictObject({
  enabled: z.boolean().optional(),
  acceptNotice: z.literal(true).optional(),
  briefEmail: z.boolean().optional(),
  monthlyBudgetUsd: z.number().min(0).max(MAX_MONTHLY_BUDGET_USD).optional(),
});

export async function PATCH(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    assertTenantOwner(actor, "Only the workspace owner can manage AI settings.");
    const body = Body.parse(await request.json());
    const before = await prisma.tenantAiSettings.findUnique({ where: { tenantId: actor.tenantId } });
    const consentAt = body.acceptNotice ? (before?.consentAt ?? new Date()) : (before?.consentAt ?? null);
    if (body.enabled && !consentAt) throw new DomainError(400, "consent_required", "Accept the AI data notice before turning AI on.");
    const data = {
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.briefEmail !== undefined ? { briefEmail: body.briefEmail } : {}),
      ...(body.monthlyBudgetUsd !== undefined ? { monthlyBudgetMicros: BigInt(Math.round(body.monthlyBudgetUsd * 1_000_000)) } : {}),
      ...(body.acceptNotice && !before?.consentAt ? { consentAt, consentById: actor.userId } : {}),
    };
    await prisma.tenantAiSettings.upsert({ where: { tenantId: actor.tenantId }, create: { tenantId: actor.tenantId, ...data }, update: data });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "ai.settings.update",
      targetType: "TenantAiSettings",
      targetId: actor.tenantId,
      before: before ? { enabled: before.enabled, briefEmail: before.briefEmail, budgetUsd: Number(before.monthlyBudgetMicros) / 1e6, consent: !!before.consentAt } : null,
      after: { ...body },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(await aiSettingsView(actor.tenantId));
  } catch (err) {
    return handleError(err);
  }
}
