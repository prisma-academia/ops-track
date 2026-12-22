import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** OPS-002: liveness. No dependencies; used by the container HEALTHCHECK. */
export function GET() {
  return NextResponse.json(
    { status: "ok", deploymentId: process.env.NEXT_DEPLOYMENT_ID ?? process.env.DEPLOYMENT_ID ?? null },
    { headers: { "cache-control": "no-store" } },
  );
}
