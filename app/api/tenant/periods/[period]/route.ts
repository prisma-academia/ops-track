import { z } from "zod";
import { requireTenantActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnPeriod, periodState } from "@/lib/finance/periods";

/** FIN-005: a month's close state and checklist. */
export async function GET(_request: Request, { params }: { params: Promise<{ period: string }> }) {
  try {
    const actor = await requireTenantActor();
    const { period } = await params;
    return ok(await periodState(actor.tenantId, period));
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({ action: z.enum(["start_close", "cancel_close", "close", "reopen"]), reason: z.string().max(500).optional(), version: z.number().int().optional() });

export async function POST(request: Request, { params }: { params: Promise<{ period: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor();
    const { period } = await params;
    const body = Body.parse(await request.json());
    const row = await actOnPeriod(actor, period, body.action, body);
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: `period.${body.action}`, tenantId: actor.tenantId, targetType: "AccountingPeriod", targetId: row.id, after: { period, status: row.status, reason: body.reason ?? null } as object, ip: meta.ip, userAgent: meta.userAgent });
    return ok(await periodState(actor.tenantId, period));
  } catch (e) {
    return handleError(e);
  }
}
