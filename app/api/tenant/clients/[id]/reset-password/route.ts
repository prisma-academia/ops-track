import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { resetClientPassword } from "@/lib/commercial/client-password";

/** E-mail the client a temporary password and sign out every session. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key },
  // A temporary password is never kept in the replay store.
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    await resetClientPassword(actor, params.id, meta);
    return { reset: true };
  },
});
