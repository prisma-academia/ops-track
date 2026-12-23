import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { Prisma } from "@/lib/generated/prisma/client";
import { inTenantTransaction, stationAssetsRepo, tenantScope } from "@/lib/db/repositories";
import { recordStockReportReadings } from "@/lib/station/tank-readings";

const CreateStockReportSchema = z.object({
  reportDate: z.string().transform((v) => new Date(v)),
  openingStockPms: z.coerce.number().nonnegative().default(0),
  openingStockAgo: z.coerce.number().nonnegative().default(0),
  openingStockDpk: z.coerce.number().nonnegative().default(0),
  soldPms: z.coerce.number().nonnegative().default(0),
  soldAgo: z.coerce.number().nonnegative().default(0),
  soldDpk: z.coerce.number().nonnegative().default(0),
  dippings: z
    .array(
      z.object({
        tankId: z.string().min(1),
        shift: z.enum(["MORNING", "EVENING"]),
        dippingLiters: z.coerce.number().nonnegative(),
      }),
    )
    .default([]),
});

/** Daily stock reports with their tank dippings, newest first (?cursor=&take=). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_READ.key, module: "STATION" },
  handler: async ({ params, request }) => {
    const { cursor, take } = parsePagination(new URL(request.url).searchParams);
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    const reports = await repo.stockReports(params.id, { take, cursor });
    return ok(reports, buildPageMeta(reports, take));
  },
});

/** Record a daily stock report and its dippings (one per station per day). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  body: CreateStockReportSchema,
  handler: async ({ actor, body, params, meta }) => {
    const stationId = params.id;
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(stationId);
    // Every dipped tank must be one of this station's.
    await repo.assertTanksAtStation(stationId, body.dippings.map((d) => d.tankId));
    try {
      const result = await inTenantTransaction(async (scope) => {
        const report = await stationAssetsRepo(scope).createStockReport(stationId, body);
        // STN-002: the report's dips are readings on that day's tank sheet too.
        if (report) {
          await recordStockReportReadings(scope.db, {
            tenantId: actor.tenantId,
            stationId,
            reportDate: report.reportDate,
            dippings: report.tankDippings,
            recordedById: actor.userId,
          });
        }
        return report;
      });
      await audit({
        actorType: "TENANT_USER",
        actorId: actor.userId,
        action: "stock_report.create",
        tenantId: actor.tenantId,
        targetType: "DailyStockReport",
        targetId: result?.id ?? "",
        after: { reportDate: body.reportDate, dippingsRecorded: body.dippings.length } as object,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return { report: result };
    } catch (txError) {
      if (txError instanceof Prisma.PrismaClientKnownRequestError && txError.code === "P2002") {
        throw new DomainError(409, "report_exists", "A stock report already exists for this station on the selected date.");
      }
      throw txError;
    }
  },
});
