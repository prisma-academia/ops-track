import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { buildOffsetPageMeta } from "@/lib/api/pagination";
import { listParties } from "@/lib/parties/service";
import { PARTY_READ_ANY_OF } from "@/lib/parties/access";

const ROLE = z.enum(["CUSTOMER", "CLIENT_ACCOUNT_HOLDER", "SUPPLIER", "TRANSPORTER", "INTERNAL_COMPANY", "EXTERNAL_STATION_OWNER"]);

/** DM-004: the tenant's counterparties (one per real business or person), with their roles. Merged parties are hidden unless status=MERGED. */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: PARTY_READ_ANY_OF },
  query: z.object({
    q: z.string().trim().max(100).optional(),
    role: ROLE.optional(),
    status: z.enum(["ACTIVE", "INACTIVE", "MERGED"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    take: z.coerce.number().int().min(1).max(100).default(25),
  }),
  handler: async ({ actor, query }) => {
    const { total, items } = await listParties(actor.tenantId, { search: query.q, role: query.role, status: query.status, take: query.take, skip: (query.page - 1) * query.take });
    return { items, meta: buildOffsetPageMeta(total, query.page, query.take) };
  },
});
