import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { getTenantPolicy, saveTenantPolicy } from "@/lib/tenant/policy";
import { assertModeChange, dualRunReport, MODE_ORDER } from "@/lib/station/measurement-mode";

/** STN-010: the dual-run report (dips vs meters per station and product) and whether the next mode is open. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  query: z.object({ days: z.coerce.number().int().min(7).max(90).optional() }),
  handler: async ({ actor, query }) => {
    const report = await dualRunReport(actor.tenantId, { days: query.days });
    const next = MODE_ORDER[MODE_ORDER.indexOf(report.mode) + 1] ?? null;
    return { ...report, next };
  },
});

/** STN-010: change the measurement mode (owner). Forward one step on evidence, or with a written override. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change how stock is measured." },
  body: z.object({ mode: z.enum(["DIP", "HYBRID", "METER"]), overrideReason: z.string().trim().max(500).optional() }),
  handler: async ({ actor, body, meta }) => {
    const current = await getTenantPolicy(actor.tenantId);
    if (current.measurementMode === body.mode) return { mode: body.mode, version: current.version, changed: false };
    const gate = await assertModeChange({ tenantId: actor.tenantId, from: current.measurementMode, to: body.mode, isOwner: actor.isOwner, overrideReason: body.overrideReason });
    const { version: _version, ...policy } = current;
    void _version;
    const note = (gate.overridden ? `Measurement mode ${current.measurementMode} → ${body.mode}, override: ${body.overrideReason}` : `Measurement mode ${current.measurementMode} → ${body.mode} (dual run within tolerance)`).slice(0, 200);
    const row = await saveTenantPolicy({ tenantId: actor.tenantId, policy: { ...policy, measurementMode: body.mode }, createdById: actor.userId, note });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "tenant.measurement_mode", targetType: "TenantPolicy", targetId: row.id, before: { measurementMode: current.measurementMode }, after: { measurementMode: body.mode, overridden: gate.overridden, reason: body.overrideReason ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return { mode: body.mode, version: row.version, changed: true, overridden: gate.overridden };
  },
});
