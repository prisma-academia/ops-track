import { cache } from "react";
import { findUsableSession, sessionCookieNames, type SessionKind } from "@/lib/auth/session-token";
import { getContext, IMPERSONATION_READ_ONLY, type RequestContext } from "@/lib/db/tenant-context";
import { basePrisma } from "@/lib/db/base-client";
import { resolveHost } from "@/lib/auth/context";

/**
 * Resolve the tenant-scoping context for the Prisma guard extension.
 *
 * Priority:
 *  1. Explicit ALS context (`runWithContext`) — used by tenant-creation
 *     transactions that must bind a not-yet-cookied tenant.
 *  2. Active session cookie (platform / tenant / client).
 *  3. Host subdomain → tenant (pre-session flows: login, register, forgot).
 *
 * `AsyncLocalStorage.enterWith` is unreliable across Next's async boundaries,
 * so steps 2–3 derive context from request-scoped `cookies()` / `headers()`,
 * which ARE reliable in the App Router. Internal lookups use the un-extended
 * `basePrisma` — the same pool as `prisma` (H-7) — so there is no scoping and no recursion.
 */

// Cookie names and session rules come from the dependency-free session-token
// module (importing session.ts would create a cycle through lib/db/client).

async function fromSession(): Promise<RequestContext | null> {
  let jar: { get(name: string): { value: string } | undefined };
  try {
    const { cookies } = await import("next/headers");
    jar = await cookies();
  } catch {
    return null; // not in a request scope
  }

  // DOM-002: only the cookie that belongs to this host class counts. A
  // platform cookie (legacy Domain=<apex>) arriving on a tenant host must
  // never yield the unfiltered platform context, and vice versa.
  let hostMode: string = "unknown";
  try {
    const { headers } = await import("next/headers");
    hostMode = resolveHost((await headers()).get("host")).mode;
  } catch {
    return null;
  }
  const kinds: SessionKind[] = hostMode === "platform" ? ["PLATFORM"] : hostMode === "tenant" ? ["TENANT", "CLIENT", "TRANSPORTER"] : [];
  let token: string | undefined;
  for (const kind of kinds) {
    for (const name of sessionCookieNames(kind)) {
      token = jar.get(name)?.value;
      if (token) break;
    }
    if (token) break;
  }
  if (!token) return null;

  // SEC-012: hashed lookup with expiry, revocation and the idle limit.
  const s = await findUsableSession<NonNullable<Awaited<ReturnType<typeof basePrisma.session.findUnique>>>>(basePrisma, token);
  if (!s) return null;

  if (s.userType === "PLATFORM") {
    return hostMode === "platform" ? { mode: "platform", tenantId: null } : null;
  }
  if (hostMode !== "tenant") return null;
  if (s.userType === "TENANT") {
    // ID-008: a view-only support session stays view-only even on this fallback path.
    const viewOnly = !!s.impersonationId && s.impersonationReadOnly !== false;
    return { mode: "tenant-admin", tenantId: s.tenantId, ...(viewOnly ? { writePolicy: IMPERSONATION_READ_ONLY } : {}) };
  }
  return { mode: "tenant-client", tenantId: s.tenantId };
}

async function fromHost(): Promise<RequestContext | null> {
  let host: string | null;
  try {
    const { headers } = await import("next/headers");
    host = (await headers()).get("host");
  } catch {
    return null;
  }
  const h = resolveHost(host);
  if (h.mode === "platform") return { mode: "platform", tenantId: null };
  if (h.mode === "tenant") {
    const tenant = await basePrisma.tenant.findUnique({
      where: { slug: h.slug },
      select: { id: true },
    });
    if (tenant) return { mode: "tenant-admin", tenantId: tenant.id };
  }
  return null;
}

const resolveCached = cache(
  async (): Promise<RequestContext | null> => {
    return (await fromSession()) ?? (await fromHost());
  }
);

export async function resolveRequestContext(): Promise<RequestContext | null> {
  const explicit = getContext();
  if (explicit) return explicit;
  return resolveCached();
}
