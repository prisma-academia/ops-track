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
};

export type RequestContext = {
  mode: ContextMode;
  tenantId: string | null;
  writePolicy?: WritePolicy;
};

const storage = new AsyncLocalStorage<RequestContext>();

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
}

export function getContext(): RequestContext | undefined {
  return storage.getStore();
}

export function requireContext(): RequestContext {
  const ctx = storage.getStore();
  if (!ctx) throw new Error("No request context. Wrap with runWithContext().");
  return ctx;
}

export function requireTenantId(): string {
  const ctx = requireContext();
  if (!ctx.tenantId) throw new Error("Tenant context required but none set.");
  return ctx.tenantId;
}
