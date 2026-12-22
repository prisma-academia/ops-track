/**
 * An expected business-rule failure with an HTTP status and a stable code.
 * Kept free of imports so library code (and the worker bundle) can throw it
 * without pulling in Next.js, auth guards or response helpers.
 */
export class DomainError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
