import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/guards";
import { fail } from "./respond";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/observability/glitchtip";
import { BillingReadOnlyError } from "@/lib/billing/read-only-error";
import { InvalidTransitionError } from "@/lib/billing/lifecycle";
import { MoneyParseError } from "@/lib/shared/money";
import { TemplateRenderError } from "@/lib/shared/message-template";
import { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "./domain-error";
import { currentRequestId, requestIdOf } from "./request-id";
import type { ErrorCode } from "./error-catalogue";

type Mapped = { status: number; code: ErrorCode; message: string };

/**
 * ARCH-002: map the Prisma errors a handler did not catch to honest statuses
 * instead of a generic 500. Never echoes model/field names to the client.
 * Statuses match the catalogue (one code, one status).
 */
export function prismaErrorResponse(err: unknown): Mapped | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
  switch (err.code) {
    case "P2002":
      return { status: 409, code: "conflict", message: "This already exists." };
    case "P2025":
      return { status: 404, code: "not_found", message: "Not found." };
    case "P2003":
      return { status: 400, code: "in_use", message: "This record is linked to other records." };
    case "P2034":
      return { status: 409, code: "retry", message: "Another change happened at the same time. Please retry." };
    default:
      return null;
  }
}

/**
 * ARCH-002: the typed errors library code throws that are not DomainErrors.
 * Each is an expected outcome (bad input, a refused transition), never a 500.
 */
export function knownErrorResponse(err: unknown): Mapped | null {
  if (err instanceof InvalidTransitionError) {
    return { status: 409, code: "invalid_transition", message: `This can't be done while the subscription is ${err.from.toLowerCase().replace(/_/g, " ")}.` };
  }
  if (err instanceof MoneyParseError) return { status: 400, code: "invalid_amount", message: err.message };
  if (err instanceof TemplateRenderError) {
    return { status: 400, code: "validation_error", message: err.code === "missing_variable" ? `{{${err.variable}}} has no value.` : `{{${err.variable}}} is not a declared variable.` };
  }
  return prismaErrorResponse(err);
}

/**
 * The one place an error becomes a status, a stable code and a message.
 * Expected errors map to 4xx; anything else is logged, reported and becomes
 * a 500 `server_error` that never leaks the cause. `requestId` (the call's
 * `x-request-id`) goes into the log line when given.
 */
export function describeError(err: unknown, requestId?: string | null): { status: number; code: string; message: string } {
  if (err instanceof AuthError) {
    const code = err.status === 401 ? "unauthorized" : err.status === 404 ? "not_found" : "forbidden";
    return { status: err.status, code, message: err.message };
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return { status: 400, code: "validation_error", message: `${first?.path.join(".") ?? "input"}: ${first?.message ?? "invalid"}` };
  }
  if (err instanceof DomainError) return { status: err.status, code: err.code, message: err.message };
  if (err instanceof BillingReadOnlyError) return { status: err.status, code: err.code, message: err.message };
  const mapped = knownErrorResponse(err);
  if (mapped) {
    logger.warn({ err, requestId }, "known_error_mapped");
    return mapped;
  }
  logger.error({ err, requestId }, "unhandled_api_error");
  // OPS-011: handled 500s never reach instrumentation.onRequestError.
  void reportError(err, { routeType: "route" });
  return { status: 500, code: "server_error", message: "Something went wrong." };
}

/**
 * An error as the `{ data: null, error }` envelope. `defineRoute` passes the
 * request id, which goes into the body too. Callers that pass none (legacy
 * handlers) get the one bound for the request when an auth guard ran (ARCH-002).
 * Public handlers with no guard pass their `Request`, so an error thrown
 * before any guard ran still carries the id proxy.ts put on the request.
 */
export function handleError(err: unknown, requestId?: string | Request | null) {
  const id = (typeof requestId === "string" ? requestId : requestIdOf(requestId)) ?? currentRequestId();
  const e = describeError(err, id);
  return fail(e.status, e.code, e.message, id);
}

export { DomainError };
