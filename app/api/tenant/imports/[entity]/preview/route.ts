import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission } from "@/lib/auth/permissions";
import { columnsOf, IMPORT_ENTITIES, IMPORT_META, previewImport, type ImportEntity } from "@/lib/onboarding/imports";

/** PLAT-003: what each row of the file would do (create, update, unchanged) and its errors. Writes nothing. */
export const POST = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_STATIONS_WRITE.key, PERMISSIONS.TENANT_FLEET_WRITE.key, PERMISSIONS.TENANT_FLEET_CUSTOMERS_WRITE.key] },
  body: z.object({ csv: z.string().min(1).max(2_000_000) }),
  idempotent: false,
  handler: async ({ actor, params, body }) => {
    if (!IMPORT_ENTITIES.includes(params.entity as ImportEntity)) throw new DomainError(404, "not_found", "Unknown import.");
    const { refs: _refs, rows, ...rest } = await previewImport(actor.tenantId, params.entity as ImportEntity, body.csv);
    void _refs;
    const allowed = hasPermission(actor, IMPORT_META[params.entity as ImportEntity].permission);
    return { ...rest, allowed, columns: columnsOf(params.entity as ImportEntity), rows: rows.map(({ data: _d, ...r }) => (void _d, r)) };
  },
});
