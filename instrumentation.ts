import type { Instrumentation } from "next";

/** OPS-011: every server error is logged (redacted) and sent to GlitchTip. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ logger }, { reportError }] = await Promise.all([
    import("@/lib/logger"),
    import("@/lib/observability/glitchtip"),
  ]);
  const error = err as Error & { digest?: string };
  const ctx = {
    path: request.path.split("?")[0],
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
    digest: error.digest,
  };
  logger.error({ err: error, ...ctx }, "request_error");
  await reportError(error, ctx);
};
