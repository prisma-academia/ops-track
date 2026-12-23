import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { applyImport, IMPORT_ENTITIES, type ImportEntity } from "@/lib/onboarding/imports";

const NEEDS: Record<ImportEntity, "STATION" | "FLEET"> = { stations: "STATION", tanks: "STATION", transporters: "FLEET", trucks: "FLEET", drivers: "FLEET" };

/** PLAT-003: apply an import. All rows or none; running the same file again changes nothing. */
export const POST = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_STATIONS_WRITE.key, PERMISSIONS.TENANT_FLEET_WRITE.key] },
  body: z.object({ csv: z.string().min(1).max(2_000_000) }),
  handler: async ({ actor, params, body, meta }) => {
    const entity = params.entity as ImportEntity;
    if (!IMPORT_ENTITIES.includes(entity)) throw new DomainError(404, "not_found", "Unknown import.");
    const key = NEEDS[entity] === "STATION" ? PERMISSIONS.TENANT_STATIONS_WRITE.key : PERMISSIONS.TENANT_FLEET_WRITE.key;
    if (!hasPermission(actor, key)) throw new DomainError(403, "forbidden", "You don't have permission to import these.");
    const summary = await applyImport({ tenantId: actor.tenantId, entity, csv: body.csv, userId: actor.userId });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "import.apply", targetType: "Import", targetId: entity, after: summary, ip: meta.ip, userAgent: meta.userAgent });
    return summary;
  },
});
