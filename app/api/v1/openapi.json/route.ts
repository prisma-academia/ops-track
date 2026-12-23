import { NextResponse } from "next/server";
import { buildOpenApi } from "@/lib/api/openapi";
import { V1_OPERATIONS } from "./operations";

/** ARCH-008: the OpenAPI 3.1 document for /api/v1, generated from the routes' zod schemas. Public: it holds no data. */
export function GET(request: Request) {
  const doc = buildOpenApi(V1_OPERATIONS, { version: "1.0.0", serverUrl: `${new URL(request.url).origin}/api/v1` });
  return NextResponse.json(doc, { headers: { "cache-control": "public, max-age=300" } });
}
