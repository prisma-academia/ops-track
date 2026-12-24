import { AsyncLocalStorage } from "node:async_hooks";

/**
 * ARCH-002: the call's `x-request-id` (set by proxy.ts) for code that has no
 * Request at hand, mainly legacy route handlers that call `handleError(err)`
 * without passing it. Bound by `readSessionToken` (every auth guard reads it
 * first), the same way the auth guards bind the tenant context. Not a tenant
 * context: having a request id bound grants nothing.
 */
const store = new AsyncLocalStorage<string>();

const VALID = /^[A-Za-z0-9._:-]{1,100}$/;

/** Bind `id` for the rest of the current async execution. Ignores empty or odd-looking values. */
export function enterRequestId(id: string | null | undefined): void {
  if (id && VALID.test(id)) store.enterWith(id);
}

/**
 * The id proxy.ts put on `req` (`x-request-id`), or null. For public
 * handlers that run no auth guard, so nothing bound one (ARCH-002).
 */
export function requestIdOf(req: Request | null | undefined): string | null {
  const id = req?.headers.get("x-request-id");
  return id && VALID.test(id) ? id : null;
}

/** The bound request id, or null. */
export function currentRequestId(): string | null {
  return store.getStore() ?? null;
}
