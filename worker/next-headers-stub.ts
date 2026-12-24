/**
 * The worker has no HTTP request, and its image ships only the traced parts
 * of `next` (the standalone server), which do not include `next/headers`.
 * Modules shared with the web app import it at the top level, so the worker
 * bundle points `next/headers` here (build:worker --alias). Calling either
 * function outside a request is an error in Next too.
 */
function noRequest(name: string): never {
  throw new Error(`next/headers ${name}() was called in the worker, which has no request scope.`);
}

export async function headers(): Promise<never> {
  return noRequest("headers");
}

export async function cookies(): Promise<never> {
  return noRequest("cookies");
}

export async function draftMode(): Promise<never> {
  return noRequest("draftMode");
}
