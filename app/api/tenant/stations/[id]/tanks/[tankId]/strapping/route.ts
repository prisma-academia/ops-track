import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { latestChart, tankOf, uploadChart } from "@/lib/station/strapping-service";

/** STN-002: the tank's current strapping chart. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => {
    await tankOf(actor.tenantId, params.id, params.tankId);
    const chart = await latestChart(actor.tenantId, params.tankId);
    return { chart: chart ? { id: chart.id, version: chart.version, maxCm: chart.maxCm, maxLiters: chart.maxLiters, sourceName: chart.sourceName, createdAt: chart.createdAt, rows: (chart.points as unknown[]).length } : null };
  },
});

/** STN-002: upload a new version (CSV text: cm,litres per row). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_TANKS_WRITE.key, module: "STATION" },
  body: z.object({ csv: z.string().min(3).max(500_000), sourceName: z.string().trim().max(200).optional() }),
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const chart = await uploadChart({ tenantId: actor.tenantId, stationId: params.id, tankId: params.tankId, csv: body.csv, sourceName: body.sourceName, userId: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "tank.strapping_uploaded", targetType: "Tank", targetId: params.tankId, after: { version: chart.version, maxCm: chart.maxCm.toString(), maxLiters: chart.maxLiters.toString() }, ip: meta.ip, userAgent: meta.userAgent });
    return { chart };
  },
});
