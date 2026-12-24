import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { getTemplate } from "@/lib/comms/templates";
import { previewTemplate } from "@/lib/shared/message-template";

/** CON-007: lint and fill unsaved words with sample (or given) values. Saves nothing. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  body: z.object({
    subject: z.string().max(400).optional().nullable(),
    title: z.string().max(400).optional().nullable(),
    body: z.string().max(6000),
    data: z.record(z.string(), z.string().max(300)).optional(),
  }),
  idempotent: false,
  handler: async ({ body, params }) => {
    const t = await getTemplate(params.id);
    return previewTemplate(t.channel, t.variables, body, body.data ? { ...Object.fromEntries(t.variables.map((v) => [v.name, v.sample])), ...body.data } : undefined);
  },
});
