import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { clientIpFrom } from "@/lib/net/client-ip";
import { enforceRateLimit } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

const PRESET = { name: "csp-report", limit: 30, windowSeconds: 600 } as const;
const MAX_BYTES = 8 * 1024;
const cut = (v: unknown) => (typeof v === "string" ? v.slice(0, 300) : undefined);

/** SEC-014: collect CSP Report-Only violations (legacy report-uri and Reporting API). Always 204. */
export async function POST(request: Request) {
  try {
    await enforceRateLimit(PRESET, [clientIpFrom(request.headers) ?? "anon"]);
    const text = await request.text();
    if (text.length > MAX_BYTES) return new NextResponse(null, { status: 204 });
    const parsed = JSON.parse(text) as unknown;
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items.slice(0, 10)) {
      const r = (item as { "csp-report"?: Record<string, unknown>; body?: Record<string, unknown> })?.["csp-report"] ?? (item as { body?: Record<string, unknown> })?.body ?? {};
      logger.warn(
        {
          csp: {
            directive: cut(r["effective-directive"] ?? r["effectiveDirective"] ?? r["violated-directive"]),
            blocked: cut(r["blocked-uri"] ?? r["blockedURL"]),
            page: cut(r["document-uri"] ?? r["documentURL"]),
            source: cut(r["source-file"] ?? r["sourceFile"]),
          },
        },
        "csp_violation",
      );
    }
  } catch {
    // rate limited or malformed: drop silently
  }
  return new NextResponse(null, { status: 204 });
}
