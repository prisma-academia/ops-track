import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { tenantScope, trucksRepo, TRUCK_SORTS } from "@/lib/db/repositories";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { parseTableState } from "@/lib/ui/table-state";

const Query = z.object({
  status: z.enum(["ACTIVE", "MAINTENANCE", "OFFLINE", "ISSUE"]).optional(),
  sort: z.string().max(40).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  q: z.string().max(100).optional(),
});

/**
 * UX-002: the trucks table's full result (same search, filter and sort as the
 * screen, every page) as a streamed CSV. The export is audited.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key, module: "FLEET" },
  query: Query,
  rateLimit: { name: "table-export", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ actor, query, meta }) => {
    const state = parseTableState(query as Record<string, string | undefined>, { sortable: TRUCK_SORTS, defaultSort: null, defaultDir: "desc" });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "fleet.trucks.export",
      targetType: "Truck",
      after: { status: query.status ?? null, sort: state.sort, dir: state.dir, q: state.q || null },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    const rows = trucksRepo(tenantScope()).exportRows(state, { status: query.status ?? null });
    async function* cells() {
      for await (const t of rows) {
        yield [t.name, t.plateNumber, t.transporter.name, t.truckType, t.capacityLiters.toString(), t.isActive ? t.status : "DEACTIVATED", t._count.transports, t.createdAt];
      }
    }
    return csvStreamResponse(
      csvFilename("trucks"),
      ["truck", "plate_number", "transporter", "type", "capacity_litres", "status", "trips", "added_utc"],
      cells(),
    );
  },
});
