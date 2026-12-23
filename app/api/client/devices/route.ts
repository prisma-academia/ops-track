import { defineRoute } from "@/lib/api/define-route";
import { listDevices } from "@/lib/auth/devices";

/** ID-003: devices signed in to this client account. */
export const GET = defineRoute({
  auth: { kind: "client" },
  handler: async ({ actor }) => ({ devices: await listDevices("CLIENT", actor.clientId) }),
});
