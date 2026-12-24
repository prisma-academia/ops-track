import { z } from "zod";
import { headers } from "next/headers";
import { resolveHost } from "@/lib/auth/context";
import { audit } from "@/lib/auth/audit";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { enterContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { acceptInvite, activeTenantIdForSlug, peekInvite } from "@/lib/client-portal/members";

const Token = z.string().trim().min(20).max(200);

/** COM-003: the workspace from the host; the link only works on its own workspace. */
async function bindTenant() {
  const ctx = resolveHost((await headers()).get("host"));
  if (ctx.mode !== "tenant") throw new DomainError(400, "no_tenant", "Open this link on your workspace address.");
  const tenantId = await activeTenantIdForSlug(ctx.slug);
  enterContext({ mode: "tenant-client", tenantId });
  return tenantId;
}

/** COM-003: who a set-password link is for (null when it expired or was used). */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.RESET_PASSWORD,
  query: z.object({ token: Token }),
  handler: async ({ query }) => ({ invite: await peekInvite(await bindTenant(), query.token) }),
});

/** COM-003: set the password from an invite or reset link; the person then signs in. */
export const POST = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.RESET_PASSWORD,
  body: z.object({ token: Token, password: z.string().min(1).max(200) }),
  handler: async ({ body, meta }) => {
    const tenantId = await bindTenant();
    const { memberId, email } = await acceptInvite(tenantId, body.token, body.password);
    await audit({ actorType: "CLIENT", actorId: memberId, tenantId, action: "client.member.password_set", targetType: "ClientMember", targetId: memberId, ip: meta.ip, userAgent: meta.userAgent });
    return { email, redirect: "/auth/login" };
  },
});
