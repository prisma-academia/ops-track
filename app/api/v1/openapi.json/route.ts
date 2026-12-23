import { NextResponse } from "next/server";
import { v1Document } from "./document";

/** ARCH-008: the OpenAPI 3.1 document for /api/v1, generated from the routes' zod schemas. Public: it holds no data. */
export function GET(request: Request) {
  return NextResponse.json(v1Document(new URL(request.url).origin), { headers: { "cache-control": "public, max-age=300" } });
}
