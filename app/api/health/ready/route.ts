import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";

export const dynamic = "force-dynamic";

/**
 * OPS-002: readiness. Checks the database only, with a short timeout, and
 * returns a generic body (no error text, versions or hostnames).
 */
export async function GET() {
  const started = Date.now();
  const probe = Promise.resolve(
    runWithContext({ mode: "platform", tenantId: null }, () =>
      prisma.permission.findFirst({ select: { key: true } }),
    ),
  ).then(
    () => true,
    () => false,
  );
  const ok = await Promise.race([
    probe,
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  return NextResponse.json(
    { status: ok ? "ok" : "unavailable", checks: { database: ok }, latencyMs: Date.now() - started },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
