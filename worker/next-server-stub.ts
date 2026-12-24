/**
 * The worker image ships only the traced parts of `next`, which leave out
 * `next/server`. Shared modules (lib/api/respond.ts through the error
 * helpers) import NextResponse at the top level, so the worker bundle points
 * `next/server` here (build:worker --alias). The worker never answers HTTP
 * requests; these keep the imports loadable and behave like plain Responses.
 * `after()` throws, as Next does outside a request scope, so drainSoon()
 * falls back to the outbox cron.
 */
export class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): Response {
    return Response.json(body, init);
  }

  static redirect(url: string | URL, status?: number): Response {
    return Response.redirect(url, status);
  }

  static next(): Response {
    return new Response(null);
  }
}

export function after(): never {
  throw new Error("next/server after() was called in the worker, which has no request scope.");
}
