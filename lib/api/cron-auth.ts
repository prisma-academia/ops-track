import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { enterContext } from "@/lib/db/tenant-context";

/**
 * SEC-004: authenticate scheduler calls (Dokploy schedules / worker).
 *
 * - Fails closed when CRON_SECRET is unset or shorter than 16 chars, so
 *   `Authorization: Bearer undefined` can never match.
 * - Constant-time comparison.
 * - Binds the platform request context explicitly so jobs never depend on
 *   the Host header for tenant scoping.
 */
export function isAuthorizedCronRequest(
  authorization: string | null,
  secret: string | undefined = process.env.CRON_SECRET,
): boolean {
  if (!secret || secret.length < 16) return false;
  if (!authorization || !authorization.startsWith("Bearer ")) return false;
  const given = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

/** Returns a 401 response when unauthorized, otherwise null (and binds platform context). */
export function requireCron(request: Request): NextResponse | null {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  enterContext({ mode: "platform", tenantId: null });
  return null;
}
