/**
 * ARCH-008: a TypeScript client generated from the /api/v1 OpenAPI document,
 * so the mobile apps call typed functions instead of hand-written fetches.
 * Served at GET /api/v1/sdk.ts; the app repo saves the file and commits it
 * (re-fetch after an API change; the header records the API version).
 *
 * The output is a single dependency-free module: request types per
 * operation (path params, query, JSON body) from the zod schemas, the
 * `{ data, error, meta }` envelope unwrapped, errors thrown as
 * `OpsTrackApiError` with the catalogue's codes, bearer token and
 * `x-tenant-slug` headers, and an `Idempotency-Key` on every mutation that
 * accepts one (generated per call unless the caller passes its own, which it
 * should when it retries).
 */

type Schema = Record<string, unknown> & {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema | Schema[];
  prefixItems?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  enum?: unknown[];
  const?: unknown;
  additionalProperties?: boolean | Schema;
  description?: string;
};

type Param = { name: string; in: string; required?: boolean; schema?: Schema; $ref?: string };
type OperationDoc = {
  operationId: string;
  summary?: string;
  description?: string;
  parameters?: Param[];
  requestBody?: { content: { "application/json": { schema: Schema } } };
  responses: Record<string, { content?: { "application/json"?: { schema?: Schema } } }>;
};
type OpenApiDoc = {
  info: { version: string };
  paths: Record<string, Record<string, OperationDoc>>;
  components?: { schemas?: { ErrorEnvelope?: { properties?: { error?: { properties?: { code?: { enum?: string[] } } } } } } };
};

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const prop = (name: string) => (IDENT.test(name) ? name : JSON.stringify(name));
const comment = (text: string | undefined, indent = "") => (text ? `${indent}/** ${text.replace(/\*\//g, "*\\/").replace(/\s+/g, " ").trim()} */\n` : "");
const pascal = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** JSON Schema (as zod emits it) → a TypeScript type expression. */
export function schemaToTs(schema: Schema | boolean | undefined, indent = ""): string {
  if (schema === undefined || schema === true) return "unknown";
  if (schema === false) return "never";
  if ("$ref" in schema) return "unknown";
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(" | ") || "never";
  const union = schema.anyOf ?? schema.oneOf;
  if (union) return [...new Set(union.map((s) => schemaToTs(s, indent)))].map(wrap).join(" | ");
  if (schema.allOf) return schema.allOf.map((s) => wrap(schemaToTs(s, indent))).join(" & ");
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length > 1) return types.map((t) => wrap(schemaToTs({ ...schema, type: t }, indent))).join(" | ");
  switch (types[0]) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array": {
      if (schema.prefixItems) return `[${schema.prefixItems.map((s) => schemaToTs(s, indent)).join(", ")}]`;
      const items = Array.isArray(schema.items) ? schema.items[0] : schema.items;
      return `Array<${schemaToTs(items, indent)}>`;
    }
    case "object":
      return objectToTs(schema, indent);
    default:
      return schema.properties ? objectToTs(schema, indent) : "unknown";
  }
}

const wrap = (t: string) => (/^[\w$."[\]<>]+$/.test(t) || t.startsWith("{") || t.startsWith("Array<") ? t : `(${t})`);

function objectToTs(schema: Schema, indent: string): string {
  const props = Object.entries(schema.properties ?? {});
  const extra = schema.additionalProperties;
  if (!props.length) return extra && extra !== true ? `Record<string, ${schemaToTs(extra, indent)}>` : "Record<string, unknown>";
  const inner = `${indent}  `;
  const lines = props.map(([name, s]) => `${comment(s.description, inner)}${inner}${prop(name)}${schema.required?.includes(name) ? "" : "?"}: ${schemaToTs(s, inner)};`);
  if (extra && extra !== true) lines.push(`${inner}[key: string]: ${schemaToTs(extra, inner)} | undefined;`);
  return `{\n${lines.join("\n")}\n${indent}}`;
}

type Built = { method: string; path: string; op: OperationDoc };

export function generateTsClient(document: object): string {
  const doc = document as OpenApiDoc;
  const ops: Built[] = [];
  for (const [path, methods] of Object.entries(doc.paths)) for (const [method, op] of Object.entries(methods)) ops.push({ method: method.toUpperCase(), path, op });
  ops.sort((a, b) => a.op.operationId.localeCompare(b.op.operationId));

  const codes = doc.components?.schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum ?? [];
  const types: string[] = [];
  const methods: string[] = [];

  for (const { method, path, op } of ops) {
    const name = pascal(op.operationId);
    const params = (op.parameters ?? []).filter((p): p is Param & { name: string } => !p.$ref);
    const pathParams = params.filter((p) => p.in === "path");
    const query = params.filter((p) => p.in === "query");
    const idempotent = (op.parameters ?? []).some((p) => p.$ref === "#/components/parameters/IdempotencyKey");
    const body = op.requestBody?.content["application/json"].schema;
    const ok = Object.entries(op.responses).find(([status]) => status !== "default");
    const dataSchema = ok?.[1].content?.["application/json"]?.schema?.properties as Record<string, Schema> | undefined;

    const fields: string[] = [];
    if (pathParams.length) {
      types.push(`export type ${name}Params = { ${pathParams.map((p) => `${prop(p.name)}: string`).join("; ")} };`);
      fields.push(`params: ${name}Params`);
    }
    if (query.length) {
      types.push(`export type ${name}Query = {\n${query.map((p) => `  ${prop(p.name)}${p.required ? "" : "?"}: ${schemaToTs(p.schema, "  ")};`).join("\n")}\n};`);
      fields.push(`query${query.some((p) => p.required) ? "" : "?"}: ${name}Query`);
    }
    if (body) {
      types.push(`export type ${name}Body = ${schemaToTs(body)};`);
      fields.push(`body: ${name}Body`);
    }
    types.push(`export type ${name}Data = ${dataSchema?.data ? schemaToTs(dataSchema.data) : "unknown"};`);

    const argType = fields.length ? `{ ${fields.join("; ")} }` : "";
    const argOptional = fields.every((f) => f.startsWith("query?"));
    const arg = fields.length ? `args${argOptional ? "?" : ""}: ${argType}, ` : "";
    const pathExpr = "`" + path.replace(/\{([^}]+)\}/g, (_m, p: string) => `\${encodeURIComponent(args.params.${p})}`) + "`";
    methods.push(
      `${comment(`${op.summary ?? ""}${op.description ? ` ${op.description}` : ""} \`${method} ${path}\``, "    ")}` +
        `    ${op.operationId}: (${arg}call?: CallOptions) =>\n` +
        `      request<${name}Data>({ method: "${method}", path: ${pathExpr}${query.length ? ", query: args?.query" : ""}${body ? ", body: args.body" : ""}, idempotent: ${idempotent} }, call),`,
    );
  }

  return `/* eslint-disable */
// OpsTrack API client, generated from the /api/v1 OpenAPI document (API version ${doc.info.version}).
// Do not edit: fetch it again from /api/v1/sdk.ts after an API change.

export type ApiErrorCode = ${codes.length ? codes.map((c) => JSON.stringify(c)).join(" | ") : "string"};

export class OpsTrackApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | (string & {});
  readonly details?: unknown;
  constructor(status: number, code: ApiErrorCode | (string & {}), message: string, details?: unknown) {
    super(message);
    this.name = "OpsTrackApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type ClientOptions = {
  /** e.g. https://api.example.com/api/v1 */
  baseUrl: string;
  /** The session token (bearer). Called before every request. */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** The workspace slug, sent as x-tenant-slug. */
  tenantSlug?: string | (() => string | null | undefined);
  headers?: Record<string, string>;
  fetch?: typeof fetch;
};

export type CallOptions = {
  /** Reuse the same key when retrying a mutation; a repeat returns the first response. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
};

${types.join("\n")}

type Envelope<T> = { data: T | null; error: { code: string; message: string; details?: unknown } | null; meta?: unknown };

const newKey = () => (globalThis.crypto && "randomUUID" in globalThis.crypto ? globalThis.crypto.randomUUID() : \`\${Date.now().toString(36)}-\${Math.random().toString(36).slice(2)}\`);

export function createOpsTrackClient(options: ClientOptions) {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = options.baseUrl.replace(/\\/$/, "");

  async function request<T>(req: { method: string; path: string; query?: Record<string, unknown>; body?: unknown; idempotent: boolean }, call?: CallOptions): Promise<T> {
    const url = new URL(base + req.path);
    for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const headers: Record<string, string> = { accept: "application/json", ...options.headers, ...call?.headers };
    const token = await options.getToken?.();
    if (token) headers.authorization = \`Bearer \${token}\`;
    const slug = typeof options.tenantSlug === "function" ? options.tenantSlug() : options.tenantSlug;
    if (slug) headers["x-tenant-slug"] = slug;
    if (req.body !== undefined) headers["content-type"] = "application/json";
    if (req.idempotent) headers["idempotency-key"] = call?.idempotencyKey ?? newKey();
    const res = await doFetch(url.toString(), { method: req.method, headers, body: req.body === undefined ? undefined : JSON.stringify(req.body), signal: call?.signal });
    const json = (await res.json().catch(() => null)) as Envelope<T> | null;
    if (!res.ok || !json || json.error) {
      throw new OpsTrackApiError(res.status, json?.error?.code ?? "http_error", json?.error?.message ?? \`Request failed (\${res.status}).\`, json?.error?.details);
    }
    return json.data as T;
  }

  return {
${methods.join("\n")}
  };
}

export type OpsTrackClient = ReturnType<typeof createOpsTrackClient>;
`;
}
