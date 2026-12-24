import { randomUUID } from "node:crypto";

/**
 * OPS-011: minimal error reporter for the shared GlitchTip (Sentry protocol,
 * `store` endpoint). No SDK: one fetch per error, 2 s timeout, never throws,
 * and never sends cookies, auth headers or request bodies.
 */
export type ParsedDsn = { storeUrl: string; publicKey: string };

export function parseDsn(dsn: string | undefined | null): ParsedDsn | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\/+|\/+$/g, "").split("/").pop();
    if (!u.username || !projectId) return null;
    const prefix = u.pathname.replace(/\/?[^/]+\/?$/, "");
    return {
      storeUrl: `${u.protocol}//${u.host}${prefix}/api/${projectId}/store/`,
      publicKey: decodeURIComponent(u.username),
    };
  } catch {
    return null;
  }
}

export type ErrorContext = {
  path?: string;
  method?: string;
  routePath?: string;
  routeType?: string;
  digest?: string;
  tenantId?: string | null;
};

export function buildEvent(err: unknown, ctx: ErrorContext = {}) {
  const e = err instanceof Error ? err : new Error(String(err));
  return {
    event_id: randomUUID().replace(/-/g, ""),
    timestamp: new Date().toISOString(),
    platform: "node",
    level: "error",
    logger: "opstrack",
    environment: process.env.NODE_ENV ?? "development",
    release: process.env.NEXT_DEPLOYMENT_ID || process.env.DEPLOYMENT_ID || undefined,
    server_name: undefined,
    tags: {
      route: ctx.routePath,
      route_type: ctx.routeType,
      digest: ctx.digest,
      ...(ctx.tenantId ? { tenant: ctx.tenantId } : {}),
    },
    // Path without the query string (it can carry tokens).
    request: ctx.path ? { url: ctx.path.split("?")[0], method: ctx.method } : undefined,
    exception: {
      values: [
        {
          type: e.name || "Error",
          value: e.message,
          stacktrace: e.stack
            ? {
                frames: e.stack
                  .split("\n")
                  .slice(1, 30)
                  .reverse()
                  .map((line) => ({ function: line.trim() })),
              }
            : undefined,
        },
      ],
    },
  };
}

export async function reportError(err: unknown, ctx: ErrorContext = {}): Promise<void> {
  const dsn = parseDsn(process.env.SENTRY_DSN);
  if (!dsn) return;
  try {
    await fetch(dsn.storeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=opstrack/1`,
      },
      body: JSON.stringify(buildEvent(err, ctx)),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // Reporting must never break the request path.
  }
}
