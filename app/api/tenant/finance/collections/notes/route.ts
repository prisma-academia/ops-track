import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { NOTE_KINDS, addCollectionNote, notesForClient } from "@/lib/finance/collection-notes";

/** FIN-003: one client's collections log (calls, visits, notes and promises to pay), newest first. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  query: z.object({ clientId: z.string().min(1).max(100), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  handler: async ({ actor, query }) => ({ notes: await notesForClient(actor, query.clientId, query.limit) }),
});

/** FIN-003: add to the log. A PROMISE (amount and date) replaces the client's earlier open promise. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
  body: z.object({
    clientId: z.string().min(1).max(100),
    invoiceId: z.string().min(1).max(100).nullable().optional(),
    kind: z.enum(NOTE_KINDS),
    body: z.string().trim().min(3).max(2_000),
    promisedAmount: z.number().positive().max(1_000_000_000).nullable().optional(),
    promisedFor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").nullable().optional(),
  }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const result = await addCollectionNote(actor, body);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "collection_note.create", targetType: "Client", targetId: body.clientId,
      after: { noteId: result.note.id, kind: body.kind, invoiceId: body.invoiceId ?? null, promisedAmount: body.promisedAmount ?? null, promisedFor: body.promisedFor ?? null, replacedPromises: result.replacedPromises },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return result;
  },
});
