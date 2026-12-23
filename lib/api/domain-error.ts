import type { ErrorCode } from "./error-catalogue";

/**
 * An expected business-rule failure with an HTTP status and a stable code.
 * Kept free of runtime imports so library code (and the worker bundle) can
 * throw it without pulling in Next.js, auth guards or response helpers.
 *
 * ARCH-002: `code` is typed against the catalogue (lib/api/error-catalogue.ts),
 * so an uncatalogued code fails `tsc`, not just the catalogue test.
 */
export class DomainError extends Error {
  status: number;
  code: ErrorCode;
  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
