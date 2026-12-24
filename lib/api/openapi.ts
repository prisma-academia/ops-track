import { z } from "zod";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import type { RouteSpec } from "@/lib/api/define-route";

/**
 * ARCH-008: an OpenAPI 3.1 document generated from the zod schemas routes
 * are defined with, so the contract can't drift from the code. Every
 * response uses the one envelope: `{ data, error, meta }`.
 */
export type Operation = { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; summary: string; tag: string; spec: RouteSpec };

const SECURITY: Record<RouteSpec["auth"]["kind"], Record<string, string[]>[]> = {
  tenant: [{ tenantSession: [] }, { bearer: [] }],
  client: [{ clientSession: [] }, { bearer: [] }],
  platform: [{ platformSession: [] }],
  public: [],
  transporter: [{ transporterSession: [] }],
  cron: [{ cronSecret: [] }],
  webhook: [],
};

const schemaOf = (s: z.ZodType, io: "input" | "output" = "input") => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(s, { io, unrepresentable: "any" }) as Record<string, unknown>;
  void _drop;
  return rest;
};

function authNote(auth: RouteSpec["auth"]): string {
  if (auth.kind === "webhook") return `Caller: the ${auth.provider} webhook (request signature checked).`;
  if (auth.kind !== "tenant") return `Caller: ${auth.kind}${"permission" in auth && auth.permission ? `, permission \`${auth.permission}\`` : ""}.`;
  const parts = [auth.ownerOnly ? "owner only" : null, auth.permission ? `permission \`${auth.permission}\`` : null, auth.anyOf ? `any of ${auth.anyOf.map((k) => `\`${k}\``).join(", ")}` : null, auth.module ? `${auth.module} module` : null].filter(Boolean);
  return `Caller: tenant user${parts.length ? ` (${parts.join("; ")})` : ""}.`;
}

/** `/tenant/clients/[id]/account` → `/tenant/clients/{id}/account` and its path parameters. */
function pathOf(p: string) {
  const params = [...p.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
  return { path: p.replace(/\[([^\]]+)\]/g, "{$1}"), params };
}

export function buildOpenApi(ops: Operation[], info: { version: string; serverUrl?: string }) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of ops) {
    const { path, params } = pathOf(op.path);
    const mutation = op.method !== "GET";
    const parameters: unknown[] = params.map((name) => ({ name, in: "path", required: true, schema: { type: "string" } }));
    if (op.spec.query) {
      const q = schemaOf(op.spec.query) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(q.properties ?? {})) parameters.push({ name, in: "query", required: q.required?.includes(name) ?? false, schema });
    }
    if (mutation && op.spec.idempotent) parameters.push({ $ref: "#/components/parameters/IdempotencyKey" });
    paths[path] ??= {};
    paths[path][op.method.toLowerCase()] = {
      summary: op.summary,
      description: authNote(op.spec.auth),
      tags: [op.tag],
      operationId: `${op.method.toLowerCase()}${path.replace(/[{}]/g, "").split(/[/-]/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join("")}`,
      security: SECURITY[op.spec.auth.kind],
      ...(parameters.length ? { parameters } : {}),
      ...(op.spec.body ? { requestBody: { required: true, content: { "application/json": { schema: schemaOf(op.spec.body) } } } } : {}),
      responses: {
        [String(op.spec.status)]: { description: "Success", content: { "application/json": { schema: op.spec.response ? envelopeOf(schemaOf(op.spec.response, "output")) : { $ref: "#/components/schemas/Envelope" } } } },
        default: { description: "Error (see `error.code`)", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } } } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "OpsTrack API", version: info.version, description: "Version 1 of the OpsTrack API. Every response is `{ data, error, meta }`. Mutations accept an `Idempotency-Key` header; a repeat with the same key returns the first response." },
    ...(info.serverUrl ? { servers: [{ url: info.serverUrl }] } : {}),
    paths,
    components: {
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer", description: "Mobile apps: the session token, with `x-tenant-slug`." },
        tenantSession: { type: "apiKey", in: "cookie", name: "__Host-mt-tenant", description: "Browser sessions; set by sign-in." },
        clientSession: { type: "apiKey", in: "cookie", name: "__Host-mt-client", description: "Browser sessions; set by sign-in." },
        platformSession: { type: "apiKey", in: "cookie", name: "__Host-mt-platform", description: "Console sessions; set by sign-in." },
        transporterSession: { type: "apiKey", in: "cookie", name: "__Host-mt-transporter", description: "Transporter portal sessions (FLT-012); set by the portal sign-in." },
        cronSecret: { type: "http", scheme: "bearer", description: "Scheduler calls: the deployment's CRON_SECRET." },
      },
      parameters: { IdempotencyKey: { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 200 } } },
      schemas: {
        Envelope: { type: "object", properties: { data: {}, error: { type: "null" }, meta: { type: ["object", "null"] } }, required: ["data", "error"] },
        ErrorEnvelope: {
          type: "object",
          properties: { data: { type: "null" }, error: { type: "object", properties: { code: { type: "string", enum: Object.keys(ERROR_CATALOGUE).sort() }, message: { type: "string" }, details: {}, requestId: { type: "string", description: "The call's x-request-id, for support" } }, required: ["code", "message"] } },
          required: ["data", "error"],
        },
      },
    },
  };
}

/** ARCH-008: the success envelope with a typed `data`, for routes that declare `response`. */
function envelopeOf(data: Record<string, unknown>) {
  return { type: "object", properties: { data, error: { type: "null" }, meta: { type: ["object", "null"] } }, required: ["data", "error"] };
}
