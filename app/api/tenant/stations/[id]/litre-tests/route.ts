import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { zUploadedFile } from "@/lib/storage/file-ref";
import { zBusinessDate } from "@/lib/shared/time";
import { litreTestBoard, recordLitreTest } from "@/lib/station/litre-tests";

/** STN-011: each nozzle's latest litre test and when the next is due, and the station's test log. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => litreTestBoard(actor.tenantId, params.id, { take: 100 }),
});

/** STN-011: record a litre test or calibration on a nozzle (beyond tolerance raises an equipment fault on it). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: z.object({
    nozzleId: z.string().min(1),
    kind: z.enum(["LITRE_TEST", "CALIBRATION"]).optional(),
    testedAt: z.coerce.date().optional().nullable(),
    pumpLitres: z.coerce.number().positive().max(10_000),
    measuredLitres: z.coerce.number().min(0).max(10_000),
    testedBy: z.string().trim().max(120).optional().nullable(),
    certificateNumber: z.string().trim().max(80).optional().nullable(),
    certificateUrl: zUploadedFile(1000).optional().nullable(),
    nextDueAt: zBusinessDate().optional().nullable(),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  status: 201,
  handler: async ({ actor, body, params, meta }) => {
    const t = await recordLitreTest(actor, params.id, body);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "litre_test.recorded", targetType: "LitreTest", targetId: t.id, after: { nozzleId: t.nozzleId, kind: t.kind, deviationPct: Number(t.deviationPct), withinTolerance: t.withinTolerance }, ip: meta.ip, userAgent: meta.userAgent });
    return { test: { id: t.id, deviationPct: Number(t.deviationPct), withinTolerance: t.withinTolerance, ticketId: t.ticketId } };
  },
});
