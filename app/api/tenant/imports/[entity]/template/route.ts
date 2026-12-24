import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { IMPORT_ENTITIES, templateCsv, type ImportEntity } from "@/lib/onboarding/imports";

/** PLAT-003: the CSV template for an import (header + one example row). Open in Excel, fill in, "Save as CSV". */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ params }) => {
    if (!IMPORT_ENTITIES.includes(params.entity as ImportEntity)) throw new DomainError(404, "not_found", "Unknown import.");
    return new Response(templateCsv(params.entity as ImportEntity), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="opstrack-${params.entity}-template.csv"` } });
  },
});
