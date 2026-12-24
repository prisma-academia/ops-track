import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import type { z } from "zod";
import { enforceRateLimit, type RateLimitPreset } from "@/lib/auth/rate-limit";
import { clientIpFrom } from "@/lib/net/client-ip";
import { authenticate, type ActorOf, type RouteAuth } from "./define-route";
import { withContextSlot } from "@/lib/db/tenant-context";
import { describeError } from "./errors";

/**
 * ARCH-001: `defineRoute` for Server Actions (web-only forms). Same order and
 * the same error mapping: auth (and tenant context) → rate limit → zod input
 * → handler → a plain result instead of throwing, so a form can show
 * `error.message` and branch on the stable `error.code`.
 *
 *   // app/(tenant)/settings/actions.ts
 *   "use server";
 *   export const renameStation = defineAction({
 *     auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key },
 *     input: z.object({ id: z.string(), name: z.string().min(2) }),
 *     handler: async ({ actor, input }) => ({ station: await rename(actor, input) }),
 *   });
 *
 * Differences from a route, on purpose:
 *  - CSRF: Next.js only runs a Server Action for a POST whose Origin matches
 *    the host, so there is no token to check.
 *  - Idempotency: actions have no `Idempotency-Key`; forms that must not
 *    double-post should disable the button while pending (useActionState).
 *  - `redirect()` and `notFound()` inside the handler still work: Next.js'
 *    control-flow errors are rethrown, not turned into a result.
 *  - `FormData` input is turned into a plain object (last value wins) before
 *    zod sees it, so the same schema serves forms and direct calls.
 */
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export type ActionContext<A extends RouteAuth, I> = {
  actor: ActorOf<A>;
  input: I;
  meta: { ip: string | null; userAgent: string | null };
};

export type ActionOptions<A extends RouteAuth, S extends z.ZodType, T> = {
  auth: A;
  input: S;
  /** Per actor (or per IP for public actions). */
  rateLimit?: RateLimitPreset;
  handler: (ctx: ActionContext<A, z.output<S>>) => Promise<T>;
};

function plain(raw: unknown): unknown {
  if (typeof FormData !== "undefined" && raw instanceof FormData) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of raw.entries()) if (!k.startsWith("$ACTION")) out[k] = v;
    return out;
  }
  return raw ?? {};
}

export function defineAction<A extends RouteAuth, S extends z.ZodType, T>(opts: ActionOptions<A, S, T>) {
  return (raw: z.input<S> | FormData): Promise<ActionResult<T>> => withContextSlot(async () => {
    try {
      // ID-008: a server action is always a mutation, and it carries no x-opstrack-method header.
      const actor = await authenticate(opts.auth, { mutation: true });
      const h = await headers();
      const meta = { ip: clientIpFrom(h), userAgent: h.get("user-agent") };
      if (opts.rateLimit) {
        const who = !actor ? meta.ip : actor.kind === "client" ? `client:${actor.clientId}` : `${actor.kind}:${actor.userId}`;
        await enforceRateLimit(opts.rateLimit, [who]);
      }
      const input = opts.input.parse(plain(raw)) as z.output<S>;
      const data = await opts.handler({ actor: actor as ActorOf<A>, input, meta });
      return { ok: true, data };
    } catch (err) {
      unstable_rethrow(err);
      const e = describeError(err, (await headers().catch(() => null))?.get("x-request-id"));
      return { ok: false, error: { code: e.code, message: e.message } };
    }
  });
}
