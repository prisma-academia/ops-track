import { z } from "zod";
import { headers } from "next/headers";
import { resolveHost } from "@/lib/auth/context";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { enterContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { activeTenantIdForSlug } from "@/lib/client-portal/members";
import { peekFillApproveLink, redeemFillApproveLink } from "@/lib/commercial/fill-approve-link";

const Token = z.string().trim().min(20).max(200);

/** COM-002: the workspace from the host; a link only works on its own workspace. */
async function bindTenant() {
  const ctx = resolveHost((await headers()).get("host"));
  if (ctx.mode !== "tenant") throw new DomainError(400, "no_tenant", "Open this link on your workspace address.");
  const tenantId = await activeTenantIdForSlug(ctx.slug);
  enterContext({ mode: "tenant-client", tenantId });
  return tenantId;
}

/** COM-002: what a fill approve link is for (null when it isn't a link of this workspace). No sign-in. */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.RESET_PASSWORD,
  query: z.object({ token: Token }),
  handler: async ({ query }) => ({ link: await peekFillApproveLink(await bindTenant(), query.token) }),
});

/** COM-002: approve or decline the waiting fill from the link (once, until the request expires). No sign-in. */
export const POST = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.RESET_PASSWORD,
  body: z.object({ token: Token, approve: z.boolean(), note: z.string().trim().max(500).optional() }),
  handler: async ({ body, meta }) => redeemFillApproveLink(await bindTenant(), { token: body.token, approve: body.approve, note: body.note }, meta),
});
