import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { V1_OPERATIONS } from "@/app/api/v1/openapi.json/operations";
import { GET as openapi } from "@/app/api/v1/openapi.json/route";
import { GET as sdk } from "@/app/api/v1/sdk.ts/route";

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe("ARCH-008 /api/v1 and its OpenAPI document", () => {
  it("publishes every operation written with defineRoute, and only those", () => {
    const declared = walk("app/api")
      .filter((f) => f.endsWith(`${sep}route.ts`) && !f.includes(`${sep}v1${sep}`))
      .flatMap((f) => {
        const src = readFileSync(f, "utf8");
        const path = "/" + relative("app/api", f).split(sep).slice(0, -1).join("/");
        return [...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = defineRoute\(/g)].map((m) => `${m[1]} ${path}`);
      })
      .sort();
    expect(V1_OPERATIONS.map((o) => `${o.method} ${o.path}`).sort()).toEqual(declared);
    for (const op of V1_OPERATIONS) expect(op.spec, `${op.method} ${op.path}`).toBeDefined();
  });

  it("generates a 3.1 document from the zod schemas", async () => {
    const res = openapi(new Request("https://api.opstrack.test/api/v1/openapi.json"));
    const doc = (await res.json()) as { openapi: string; servers: { url: string }[]; paths: Record<string, Record<string, { parameters?: { name: string; in: string; required?: boolean }[]; requestBody?: { content: { "application/json": { schema: { properties?: Record<string, unknown>; required?: string[] } } } }; responses: Record<string, unknown>; security: unknown[]; description: string }>>; components: { schemas: { ErrorEnvelope: { properties: { error: { properties: { code: { enum: string[] } } } } } } } };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers[0].url).toBe("https://api.opstrack.test/api/v1");

    const compute = doc.paths["/tenant/stations/{id}/tanks/{tankId}/strapping/compute"].get;
    expect(compute.parameters?.map((p) => `${p.in}:${p.name}${p.required ? "!" : ""}`)).toEqual(["path:id!", "path:tankId!", "query:dipCm!", "query:waterCm", "query:temperatureC"]);
    expect(compute.description).toContain("STATION module");

    const upload = doc.paths["/tenant/stations/{id}/tanks/{tankId}/strapping"].post;
    expect(upload.requestBody?.content["application/json"].schema.required).toEqual(["csv"]);
    expect(Object.keys(upload.responses)).toEqual(["201", "default"]);
    expect(upload.parameters?.some((p) => (p as { $ref?: string }).$ref === "#/components/parameters/IdempotencyKey")).toBe(true);

    const mode = doc.paths["/tenant/policy/measurement-mode"].post;
    expect(mode.description).toContain("owner only");
    expect(doc.components.schemas.ErrorEnvelope.properties.error.properties.code.enum).toContain("mode_not_ready");
    // Console routes answer 404 under /api/v1, so the document leaves them out.
    expect(Object.keys(doc.paths).some((p) => p.startsWith("/platform/"))).toBe(false);
  });

  it("serves a generated TypeScript client", async () => {
    const res = sdk(new Request("https://api.opstrack.test/api/v1/sdk.ts"));
    expect(res.status).toBe(200);
    const src = await res.text();
    expect(src).toContain("export function createOpsTrackClient");
    expect(src).toContain("postAuthRefresh: (args: { body: PostAuthRefreshBody }");
    expect(src).toMatch(/export type PostAuthRefreshData = \{[\s\S]*refreshToken: string;/);
    expect(src).toContain('"idempotency-key"');
    expect(src).not.toContain("/platform/");
  });
});
