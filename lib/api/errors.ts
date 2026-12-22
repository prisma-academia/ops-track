import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/guards";
import { fail } from "./respond";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/observability/glitchtip";
import { BillingReadOnlyError } from "@/lib/billing/read-only-error";
import { Prisma } from "@/lib/generated/prisma/client";

/**
 * ARCH-002: map the Prisma errors a handler did not catch to honest statuses
 * instead of a generic 500. Never echoes model/field names to the client.
 */
export function prismaErrorResponse(err: unknown): { status: number; code: string; message: string } | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
  switch (err.code) {
    case "P2002":
      return { status: 409, code: "conflict", message: "This already exists." };
    case "P2025":
      return { status: 404, code: "not_found", message: "Not found." };
    case "P2003":
      return { status: 409, code: "in_use", message: "This record is linked to other records." };
    case "P2034":
      return { status: 409, code: "retry", message: "Another change happened at the same time. Please retry." };
    default:
      return null;
  }
}

export function handleError(err: unknown) {
  if (err instanceof AuthError) {
    const code = err.status === 401 ? "unauthorized" : err.status === 404 ? "not_found" : "forbidden";
    return fail(err.status, code, err.message);
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return fail(400, "validation_error", `${first?.path.join(".") ?? "input"}: ${first?.message ?? "invalid"}`);
  }
  if (err instanceof DomainError) {
    return fail(err.status, err.code, err.message);
  }
  if (err instanceof BillingReadOnlyError) {
    return fail(402, err.code, err.message);
  }
  const mapped = prismaErrorResponse(err);
  if (mapped) {
    logger.warn({ err }, "prisma_error_mapped");
    return fail(mapped.status, mapped.code, mapped.message);
  }
  logger.error({ err }, "unhandled_api_error");
  // OPS-011: handled 500s never reach instrumentation.onRequestError.
  void reportError(err, { routeType: "route" });
  return fail(500, "server_error", "Something went wrong.");
}

export class DomainError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
