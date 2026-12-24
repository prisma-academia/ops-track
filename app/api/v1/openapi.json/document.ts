import { buildOpenApi } from "@/lib/api/openapi";
import { apiAllowedOnHost } from "@/lib/routing/api-host-policy";
import { V1_OPERATIONS } from "./operations";
import { webhooksOpenApi } from "@/lib/webhooks/openapi";

export const V1_VERSION = "1.0.0";

/**
 * ARCH-008: the /api/v1 document. Only operations /api/v1 actually serves
 * (the host policy keeps console routes off it), so neither the spec nor the
 * generated client lists paths that would answer 404.
 */
export function v1Document(origin: string) {
  const served = V1_OPERATIONS.filter((op) => apiAllowedOnHost("api", `/api/v1${op.path.replace(/\[[^\]]+\]/g, "x")}`));
  // ARCH-014 follow-up: the workspace webhook events (OpenAPI 3.1 `webhooks`).
  return { ...buildOpenApi(served, { version: V1_VERSION, serverUrl: `${origin}/api/v1` }), webhooks: webhooksOpenApi("tenant") };
}
