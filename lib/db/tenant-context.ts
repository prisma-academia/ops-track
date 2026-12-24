import { AsyncLocalStorage } from "node:async_hooks";

export type ContextMode = "platform" | "tenant-admin" | "tenant-client";

/**
 * BIL-012: set by the auth guards when the tenant's billing state forbids
 * business writes. Enforced by the Prisma guard (lib/db/extension.ts).
 */
export type WritePolicy = {
  access: "read_only" | "billing_only";
  /** Epoch ms until which field-capture models stay writable (SUSPENDED grace). */
  captureUntil?: number;
  /** CON-003: shown instead of the billing wording (console read-only switch). */
  message?: string;
  /**
   * ID-008: no exceptions at all (view-only support session): only the audit
   * log may be written. Refused writes carry this code (403).
   */
  strict?: { code: string };
};

/** ID-008: the OpsTrack support ("view as") session this request runs in. */
export type ImpersonationContext = { id: string; platformUserId: string; readOnly: boolean };

/** ID-008: the write policy of a view-only support session (nothing but the audit log is written). */
export const IMPERSONATION_READ_ONLY: WritePolicy = {
  access: "read_only",
  strict: { code: "impersonation_read_only" },
  message: "This is a view-only OpsTrack support session. Nothing can be changed.",
};

export type RequestContext = {
  mode: ContextMode;
  tenantId: string | null;
  writePolicy?: WritePolicy;
  impersonation?: ImpersonationContext;
};

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * One mutable slot per request (defineRoute / defineAction open it). Under
 * Node 24 (AsyncContextFrame) `enterWith` inside an awaited guard does not
 * reach the caller after the `await`, so a handler that reads the context
 * through `tenantScope()` found none. `enterContext` also writes the slot,
 * whose object the whole request shares, and `getContext` falls back to it.
 */
const slots = new AsyncLocalStorage<{ ctx?: RequestContext }>();

/** Open a request slot so a context bound by the auth guards is seen by the rest of the request. */
export function withContextSlot<T>(fn: () => Promise<T>): Promise<T> {
  return slots.run({}, fn);
}

export function runWithContext<T>(ctx: RequestContext, fn: () => Promise<T> | T): Promise<T> | T {
  return storage.run(ctx, () => {
    const out = fn();
    // Prisma queries are lazy thenables that only run when awaited. Await
    // them inside the scope so `runWithContext(ctx, () => prisma.x.find())`
    // executes with ctx bound instead of after the scope has closed.
    if (out !== null && typeof out === "object" && typeof (out as { then?: unknown }).then === "function") {
      return (async () => await out)();
    }
    return out;
  });
}

/**
 * Bind `ctx` for the remainder of the current async execution (and all
 * following awaited calls) without a callback. Used by auth guards / page
 * loaders so the Prisma tenant-scope guard covers the whole request handler.
 */
export function enterContext(ctx: RequestContext): void {
  storage.enterWith(ctx);
  const slot = slots.getStore();
  if (slot) slot.ctx = ctx;
}

export function getContext(): RequestContext | undefined {
  return storage.getStore() ?? slots.getStore()?.ctx;
}

export function requireContext(): RequestContext {
  const ctx = getContext();
  if (!ctx) throw new Error("No request context. Wrap with runWithContext().");
  return ctx;
}

export function requireTenantId(): string {
  const ctx = requireContext();
  if (!ctx.tenantId) throw new Error("Tenant context required but none set.");
  return ctx.tenantId;
}
