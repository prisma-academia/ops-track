import { cookies, headers } from "next/headers";
import {
  LEGACY_SCOPE_COOKIE,
  SCOPE_COOKIE,
  SCOPE_HEADER,
  parseScope,
  scopeId,
  type WorkspaceScope,
} from "./scope";

/**
 * UX-003: the scope the request asked for, not yet checked against the
 * person's access. Order: the `?scope=` just chosen (header set by the proxy),
 * the remembered scope cookie, then the old browser-written cookie.
 * Callers must validate the id (`validateScope`, or a tenant-scoped lookup).
 */
export async function requestedScope(): Promise<WorkspaceScope | null> {
  const h = await headers();
  const fromHeader = parseScope(h.get(SCOPE_HEADER));
  if (fromHeader) return fromHeader;
  const jar = await cookies();
  return parseScope(jar.get(SCOPE_COOKIE)?.value) ?? parseScope(jar.get(LEGACY_SCOPE_COOKIE)?.value);
}

/** Bare station-or-organisation id (`"all"` for none), for code written against the old cookie. */
export async function requestedScopeId(): Promise<string> {
  return scopeId(await requestedScope());
}
