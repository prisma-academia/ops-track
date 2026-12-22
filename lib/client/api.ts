"use client";

/**
 * Browser API client (UX-006). Same `{ data, error }` envelope as before, but
 * it never throws, so a dropped connection or a non-JSON gateway page can no
 * longer leave a spinner running:
 *  - timeout (default 30 s) and caller abort via AbortSignal
 *  - safe parsing: HTML/empty bodies become a typed error
 *  - `error.status` and `error.requestId` (from `x-request-id`) for support
 *  - every POST carries an `Idempotency-Key` (ARCH-007); routes wrapped with
 *    `idempotent()` replay the first result instead of acting twice
 *  - GETs retry transient failures with backoff; POSTs retry only when the
 *    caller opts in (`retries`) for routes known to be idempotent
 *  - a stale CSRF token is refreshed and the request sent once more (the
 *    server rejected it before doing anything)
 */

const CSRF_COOKIE = "mt-csrf";
const CSRF_HEADER = "x-csrf-token";
const DEFAULT_TIMEOUT_MS = 30_000;

export type ApiError = { code: string; message: string; status?: number; requestId?: string | null };
export type ApiResponse<T> = { data: T | null; error: ApiError | null };

export type ApiInit = {
  headers?: Record<string, string>;
  /** Abort after this many ms (default 30 s). */
  timeoutMs?: number;
  /** Cancel from the caller (e.g. component unmount). */
  signal?: AbortSignal;
  /** POST only: reuse a key across user retries of the same submission, or `false` to send none. */
  idempotencyKey?: string | false;
  /** Extra attempts on network errors, timeouts and 502/503/504. Default: GET 2, others 0. */
  retries?: number;
};

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

async function fetchCsrf(): Promise<string> {
  const res = await fetch("/api/auth/csrf", { method: "GET", credentials: "include" });
  const body = (await res.json().catch(() => null)) as { data?: { csrfToken: string } } | null;
  return body?.data?.csrfToken ?? readCookie(CSRF_COOKIE) ?? "";
}

async function ensureCsrf(force = false): Promise<string> {
  if (!force) {
    const existing = readCookie(CSRF_COOKIE);
    if (existing) return existing;
  }
  return fetchCsrf();
}

/** A fresh key for one logical submission. Keep it until that submission succeeds. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);

function messageForStatus(status: number): string {
  if (status === 413) return "That is too large to send. Try a smaller file.";
  if (status === 401) return "Your session has ended. Sign in again.";
  if (status === 403) return "You do not have access to this.";
  if (status === 404) return "Not found.";
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (RETRYABLE_STATUS.has(status)) return "OpsTrack is temporarily unavailable. Try again in a minute.";
  return "Unexpected response from the server. Try again.";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function backoffMs(attempt: number, retryAfter: string | null): number {
  const s = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(s) && s >= 0) return Math.min(s * 1000, 10_000);
  return Math.min(500 * 2 ** attempt, 4000) + Math.floor(Math.random() * 250);
}

function timeoutSignal(ms: number, outer?: AbortSignal): { signal: AbortSignal; timedOut: () => boolean; done: () => void } {
  const ctrl = new AbortController();
  let timed = false;
  const t = setTimeout(() => {
    timed = true;
    ctrl.abort();
  }, ms);
  const onOuter = () => ctrl.abort();
  if (outer) {
    if (outer.aborted) ctrl.abort();
    else outer.addEventListener("abort", onOuter, { once: true });
  }
  return {
    signal: ctrl.signal,
    timedOut: () => timed,
    done: () => {
      clearTimeout(t);
      outer?.removeEventListener("abort", onOuter);
    },
  };
}

/** SS-005: window event a mounted <PlanLimitDialog> turns into an upgrade prompt. */
export const PLAN_LIMIT_EVENT = "opstrack:plan-limit";

function announcePlanLimit(message: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PLAN_LIMIT_EVENT, { detail: { message } }));
}

/** ID-005: window event a mounted <StepUpDialog> turns into an authenticator prompt. */
export const STEP_UP_EVENT = "opstrack:step-up";

function announceStepUp(message: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STEP_UP_EVENT, { detail: { message } }));
}

async function request<T>(method: string, url: string, body: unknown, init: ApiInit = {}): Promise<ApiResponse<T>> {
  const isWrite = method !== "GET";
  const idemKey = method === "POST" && init.idempotencyKey !== false ? (init.idempotencyKey || newIdempotencyKey()) : null;
  const attempts = 1 + Math.max(0, init.retries ?? (method === "GET" ? 2 : 0));
  let csrfRefreshed = false;

  for (let attempt = 0; attempt < attempts; attempt++) {
    const last = attempt === attempts - 1;
    const t = timeoutSignal(init.timeoutMs ?? DEFAULT_TIMEOUT_MS, init.signal);
    try {
      const headers: Record<string, string> = { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...init.headers };
      if (isWrite) headers[CSRF_HEADER] = await ensureCsrf(csrfRefreshed);
      if (idemKey) headers["Idempotency-Key"] = idemKey;

      const res = await fetch(url, {
        method,
        credentials: "include",
        headers,
        signal: t.signal,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const requestId = res.headers.get("x-request-id");
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      const envelope = parsed && typeof parsed === "object" && ("data" in parsed || "error" in parsed) ? (parsed as ApiResponse<T>) : null;

      if (envelope?.error?.code === "csrf" && isWrite && !csrfRefreshed) {
        csrfRefreshed = true;
        attempt--; // a refused CSRF check did nothing on the server: send once more with a fresh token
        continue;
      }
      const transient = RETRYABLE_STATUS.has(res.status) || envelope?.error?.code === "idempotency_in_progress";
      if (transient && !last) {
        await sleep(backoffMs(attempt, res.headers.get("retry-after")));
        continue;
      }
      if (envelope) {
        if (envelope.error) {
          envelope.error = { ...envelope.error, status: res.status, requestId };
          if (envelope.error.code === "plan_limit_reached") announcePlanLimit(envelope.error.message);
          if (envelope.error.code === "step_up_required") announceStepUp(envelope.error.message);
        }
        return envelope;
      }
      if (res.ok) return { data: parsed as T, error: null };
      return { data: null, error: { code: `http_${res.status}`, message: messageForStatus(res.status), status: res.status, requestId } };
    } catch {
      if (init.signal?.aborted) return { data: null, error: { code: "aborted", message: "Cancelled." } };
      const timedOut = t.timedOut();
      if (!last) {
        await sleep(backoffMs(attempt, null));
        continue;
      }
      return timedOut
        ? { data: null, error: { code: "timeout", message: "The server took too long to answer. Check your connection and try again." } }
        : { data: null, error: { code: "network_error", message: "Can't reach OpsTrack. Check your connection and try again." } };
    } finally {
      t.done();
    }
  }
  return { data: null, error: { code: "network_error", message: "Can't reach OpsTrack. Check your connection and try again." } };
}

export function apiPost<T>(url: string, body: unknown, init?: ApiInit): Promise<ApiResponse<T>> {
  return request<T>("POST", url, body, init);
}

export function apiPatch<T>(url: string, body: unknown, init?: ApiInit): Promise<ApiResponse<T>> {
  return request<T>("PATCH", url, body, init);
}

export function apiDelete<T>(url: string, body?: unknown, init?: ApiInit): Promise<ApiResponse<T>> {
  return request<T>("DELETE", url, body, init);
}

export function apiPut<T>(url: string, body: unknown, init?: ApiInit): Promise<ApiResponse<T>> {
  return request<T>("PUT", url, body, init);
}

export function apiGet<T>(url: string, init?: Omit<ApiInit, "idempotencyKey">): Promise<ApiResponse<T>> {
  return request<T>("GET", url, undefined, init);
}
