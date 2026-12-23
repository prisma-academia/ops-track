import { z } from "zod";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { defineRoute } from "@/lib/api/define-route";
import { loginTransporterMember } from "@/lib/fleet/transporter-portal/login";

/** FLT-012: transporter portal sign-in (its own session and cookie). */
export const POST = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.LOGIN,
  idempotent: false,
  body: z.object({
    email: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.email().max(254)),
    password: z.string().min(1).max(200),
  }),
  handler: async ({ body, meta }) => loginTransporterMember(body.email, body.password, meta),
});
