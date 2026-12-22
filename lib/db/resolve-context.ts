import { cache } from "react";
import { getContext, type RequestContext } from "@/lib/db/tenant-context";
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

// Stable cookie names (kept local to avoid importing session.ts, which would
// create an import cycle through lib/db/client).
const COOKIE = {
  platform: "__mt-platform-session",
  tenant: "__mt-tenant-session",
  client: "__mt-client-session",
} as const;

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
  const token =
    hostMode === "platform"
      ? jar.get(COOKIE.platform)?.value
      : hostMode === "tenant"
        ? (jar.get(COOKIE.tenant)?.value ?? jar.get(COOKIE.client)?.value)
        : undefined;
  if (!token) return null;

  const s = await basePrisma.session.findUnique({ where: { id: token } });
  if (!s || s.revokedAt || s.expiresAt.getTime() < Date.now()) return null;

  if (s.userType === "PLATFORM") {
    return hostMode === "platform" ? { mode: "platform", tenantId: null } : null;
  }
  if (hostMode !== "tenant") return null;
  if (s.userType === "TENANT") {
    return { mode: "tenant-admin", tenantId: s.tenantId };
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
