import { generateTsClient } from "@/lib/api/sdk";
import { v1Document } from "../openapi.json/document";

/**
 * ARCH-008: the generated TypeScript client for /api/v1 (lib/api/sdk.ts).
 * Public, like the spec it is generated from: it holds no data. The mobile
 * repo saves it, e.g. `curl -o src/api/opstrack.ts https://api.example.com/api/v1/sdk.ts`.
 */
export function GET(request: Request) {
  const source = generateTsClient(v1Document(new URL(request.url).origin));
  return new Response(source, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": 'inline; filename="opstrack-api.ts"',
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
    },
  });
}
