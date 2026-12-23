import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { previewCampaign } from "@/lib/comms/broadcasts";

/** CON-006: dry run: how many people each channel would reach, the words with sample values, and what blocks sending. Saves nothing. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  idempotent: false,
  handler: async ({ params }) => previewCampaign(params.id),
});
