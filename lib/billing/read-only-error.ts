/**
 * Thrown by the Prisma guard when a billing state forbids a write (HTTP 402).
 * ID-008: a view-only support session uses the same guard with its own code
 * and status (403 impersonation_read_only).
 */
export class BillingReadOnlyError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message = "This workspace is read-only until the subscription is paid. Go to Billing to continue.", opts: { code?: string; status?: number } = {}) {
    super(message);
    this.name = "BillingReadOnlyError";
    this.code = opts.code ?? "billing_read_only";
    this.status = opts.status ?? 402;
  }
}
