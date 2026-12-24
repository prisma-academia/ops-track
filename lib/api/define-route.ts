import type { z } from "zod";
import { requireClientActor, requirePlatformActor, requireTenantActor, assertTenantOwner } from "@/lib/auth/guards";
import { hasPermission, type ClientActor, type ClientCapability, type PermissionKey, type PlatformActor, type TenantActor } from "@/lib/auth/permissions";
import { requireTransporterActor } from "@/lib/auth/transporter-guard";
import type { TransporterActor, TransporterCapability } from "@/lib/auth/transporter-actor";
import { enforceRateLimit, type RateLimitPreset } from "@/lib/auth/rate-limit";
import { requestMeta } from "@/lib/auth/audit";
import { requireCsrf } from "./csrf-guard";
import { isAuthorizedCronRequest } from "./cron-auth";
import { enterContext, withContextSlot } from "@/lib/db/tenant-context";
import { DomainError } from "./domain-error";
import { handleError } from "./errors";
import { idempotent } from "./idempotency";
import { ok } from "./respond";

/**
 * ARCH-001: one way to write a route handler. The order is fixed:
 *
 *   CSRF (mutations) → auth (and tenant context) → rate limit → query and
 *   body validation → handler → `{ data, error }` envelope; errors map in one
 *   place. Mutations accept `Idempotency-Key` (ARCH-007) unless turned off.
 *
 *   export const POST = defineRoute({
 *     auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_WRITE.key, module: "STATION" },
 *     body: z.object({ hold: z.boolean() }),
 *     handler: async ({ actor, body, params }) => ({ client: await setCreditHold(...) }),
 *   });
 *
 * The handler returns the `data` for the envelope, or a Response to send as is.
 */
export type RouteAuth =
  | { kind: "tenant"; permission?: PermissionKey; /** Any one of these (owners always pass). */ anyOf?: readonly PermissionKey[]; module?: "FLEET" | "STATION"; ownerOnly?: boolean; forbiddenMessage?: string; /** Q5: two-step setup routes only (reachable before enrolment). */ allowMfaEnrolment?: boolean }
  | { kind: "platform"; permission?: PermissionKey }
  | { kind: "client"; /** COM-003: only client roles with this capability. */ can?: ClientCapability }
  | { kind: "public" }
  /** FLT-012: a transporter portal login; `can` limits the route to the roles with that capability. */
  | { kind: "transporter"; can?: TransporterCapability }
  /**
   * ARCH-001: a scheduler call (Dokploy schedule / worker) carrying
   * `Authorization: Bearer <CRON_SECRET>`. Binds the platform context. CSRF
   * and idempotency are off by default.
   */
  | { kind: "cron" }
  /**
   * ARCH-001: an inbound provider webhook. The raw body is read once and
   * passed to `verify` (signature check) before anything else runs; the
   * handler gets it as `rawBody`. `configured` false answers 503
   * `webhook_not_configured` (e.g. the signing secret is unset). CSRF and
   * idempotency are off by default (providers dedupe by event id).
   */
  | { kind: "webhook"; provider: string; configured?: () => boolean; verify: (rawBody: string, request: Request) => boolean | Promise<boolean> };

export type ActorOf<A extends RouteAuth> = A extends { kind: "tenant" } ? TenantActor : A extends { kind: "platform" } ? PlatformActor : A extends { kind: "client" } ? ClientActor : A extends { kind: "transporter" } ? TransporterActor : null;
type Parsed<S> = S extends z.ZodType ? z.output<S> : undefined;

export type RouteContext<A extends RouteAuth, B, Q, P> = {
  request: Request;
  actor: ActorOf<A>;
  body: Parsed<B>;
  query: Parsed<Q>;
  params: P;
  meta: { ip: string | null; userAgent: string | null };
  /** The unparsed request body; set for `webhook` routes only. */
  rawBody?: string;
};

export type RouteOptions<A extends RouteAuth, B extends z.ZodType | undefined, Q extends z.ZodType | undefined, P> = {
  auth: A;
  body?: B;
  query?: Q;
  /** Default: on for mutations. Off for webhooks and other callers that send their own token. */
  csrf?: boolean;
  /** Default: on for mutations (it does nothing without an Idempotency-Key header). */
  idempotent?: boolean;
  /** Per actor (or per IP for public routes). */
  rateLimit?: RateLimitPreset;
  /** ARCH-008: the shape of `data` on success, for the OpenAPI document and the generated client (not checked at run time). */
  response?: z.ZodType;
  /** Status for a successful envelope. Default 200. */
  status?: number;
  handler: (ctx: RouteContext<A, B, Q, P>) => Promise<unknown>;
};

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** Shared with `defineAction`: the actor for an auth kind (binds the tenant context for tenant and client callers). */
/**
 * `opts.mutation`: ID-008, refuse a view-only support session whatever the method header says (server actions).
 * `opts.request`: needed by cron routes to check the cron secret.
 */
export async function authenticate(auth: RouteAuth, opts?: { mutation?: boolean; request?: Request }): Promise<TenantActor | PlatformActor | ClientActor | TransporterActor | null> {
  const request = opts?.request;
  switch (auth.kind) {
    case "tenant": {
      const actor = await requireTenantActor(auth.permission, auth.module, { mutation: opts?.mutation, allowMfaEnrolment: auth.allowMfaEnrolment });
      if (auth.ownerOnly) assertTenantOwner(actor, auth.forbiddenMessage);
      if (auth.anyOf && !auth.anyOf.some((k) => hasPermission(actor, k))) throw new DomainError(403, "forbidden", auth.forbiddenMessage ?? "You don't have permission to do this.");
      return actor;
    }
    case "platform":
      return requirePlatformActor(auth.permission);
    case "client":
      return requireClientActor(auth.can);
    case "public":
      return null;
    case "transporter":
      return requireTransporterActor(auth.can);
    case "cron":
      if (!request || !isAuthorizedCronRequest(request.headers.get("authorization"))) throw new DomainError(401, "unauthorized", "Unauthorized");
      enterContext({ mode: "platform", tenantId: null });
      return null;
    case "webhook":
      // Verified in defineRoute, where the raw body is read.
      return null;
  }
}

async function readBody(request: Request): Promise<unknown> {
  return parseJson(await request.text());
}

function parseJson(text: string): unknown {
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return Symbol.for("invalid-json");
  }
}

export function defineRoute<A extends RouteAuth, B extends z.ZodType | undefined = undefined, Q extends z.ZodType | undefined = undefined, P extends Record<string, string> = Record<string, string>>(
  opts: RouteOptions<A, B, Q, P>,
) {
  const run = (request: Request, ctx?: { params: Promise<P> }): Promise<Response> => withContextSlot(async () => {
    try {
      const mutation = !SAFE.has(request.method);
      const machine = opts.auth.kind === "cron" || opts.auth.kind === "webhook";
      if (mutation && (opts.csrf ?? !machine)) await requireCsrf(request);
      let rawBody: string | undefined;
      const auth: RouteAuth = opts.auth;
      if (auth.kind === "webhook") {
        const hook = auth;
        if (hook.configured && !hook.configured()) throw new DomainError(503, "webhook_not_configured", "This webhook is not configured.");
        rawBody = await request.text();
        if (!(await hook.verify(rawBody, request))) throw new DomainError(400, "webhook_signature_invalid", "The webhook signature is not valid.");
      }
      const actor = await authenticate(opts.auth, { request, mutation });
      const meta = requestMeta(request);
      if (opts.rateLimit) {
        const who = !actor ? meta.ip : actor.kind === "client" ? `client:${actor.clientId}` : `${actor.kind}:${actor.userId}`;
        await enforceRateLimit(opts.rateLimit, [who]);
      }
      const query = opts.query ? opts.query.parse(Object.fromEntries(new URL(request.url).searchParams)) : undefined;
      let body: unknown;
      if (opts.body) {
        const raw = rawBody !== undefined ? parseJson(rawBody) : await readBody(request);
        if (raw === Symbol.for("invalid-json")) throw new DomainError(400, "validation_error", "The request body isn't valid JSON.");
        body = opts.body.parse(raw);
      }
      const params = (ctx ? await ctx.params : {}) as P;
      const result = await opts.handler({ request, actor: actor as ActorOf<A>, body: body as Parsed<B>, query: query as Parsed<Q>, params, meta, rawBody });
      return result instanceof Response ? result : ok(result ?? null, undefined, opts.status ?? 200);
    } catch (err) {
      return handleError(err, request.headers.get("x-request-id"));
    }
  });
  const useKey = opts.idempotent ?? !(opts.auth.kind === "cron" || opts.auth.kind === "webhook");
  const handler = useKey ? idempotentForMutations(run) : run;
  // ARCH-008: what the OpenAPI document is generated from.
  const spec: RouteSpec = { auth: opts.auth, body: opts.body, query: opts.query, response: opts.response, status: opts.status ?? 200, idempotent: useKey };
  return Object.assign(handler, { spec });
}

/** ARCH-008: the contract a route was defined with, read by `lib/api/openapi.ts`. */
export type RouteSpec = { auth: RouteAuth; body?: z.ZodType; query?: z.ZodType; response?: z.ZodType; status: number; idempotent: boolean };

/** Idempotency only applies to mutations; reads pass straight through. */
function idempotentForMutations<P>(run: (request: Request, ctx?: { params: Promise<P> }) => Promise<Response>) {
  const wrapped = idempotent(run);
  return (request: Request, ctx?: { params: Promise<P> }) => (SAFE.has(request.method) ? run(request, ctx) : wrapped(request, ctx));
}

