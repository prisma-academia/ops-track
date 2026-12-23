import { defineRoute } from "@/lib/api/define-route";
import { signOutTransporter } from "@/lib/fleet/transporter-portal/session";

/** FLT-012: sign out of the transporter portal (ends this session and clears its cookie). */
export const POST = defineRoute({
  auth: { kind: "public" },
  idempotent: false,
  handler: async () => {
    await signOutTransporter();
    return { ok: true };
  },
});
