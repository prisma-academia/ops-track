/** Thrown by the Prisma guard when a billing state forbids a write (HTTP 402). */
export class BillingReadOnlyError extends Error {
  readonly status = 402;
  readonly code = "billing_read_only";
  constructor(message = "This workspace is read-only until the subscription is paid. Go to Billing to continue.") {
    super(message);
    this.name = "BillingReadOnlyError";
  }
}
