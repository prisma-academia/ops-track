import { selfServeBillingEnabled } from "./access";
import type { LimitKey } from "./entitlements";
import { tenantEntitlements, usageFor } from "./limits";

/**
 * SS-005: tell people about a plan limit before they hit it, on the screens
 * where they add the thing (stations, trucks, users, clients). The API still
 * enforces it (402 `plan_limit_reached`, BIL-005) and the PlanLimitDialog
 * catches that; this is the in-page prompt that comes first.
 */
export type CountedLimit = Exclude<LimitKey, "aiCredits">;
export type LimitState = "ok" | "near" | "at";

/** Shown from this share of the limit (80%), or when one is left on a small plan. */
export const NEAR_LIMIT_SHARE = 0.8;

/** Pure: where usage stands against a limit. `null` limit = unlimited. */
export function limitState(used: number, limit: number | null): LimitState {
  if (limit === null) return "ok";
  if (used >= limit) return "at";
  if (used >= Math.ceil(limit * NEAR_LIMIT_SHARE) || limit - used <= 1) return "near";
  return "ok";
}

const NOUN: Record<CountedLimit, [string, string]> = {
  stations: ["station", "stations"],
  trucks: ["truck", "trucks"],
  users: ["active user", "active users"],
  clients: ["active client", "active clients"],
};

export type LimitPrompt = {
  key: CountedLimit;
  state: Exclude<LimitState, "ok">;
  used: number;
  limit: number;
  title: string;
  body: string;
};

/** Pure: the words for a limit prompt, or null when there is nothing to say. */
export function limitPromptFor(key: CountedLimit, used: number, limit: number | null): LimitPrompt | null {
  const state = limitState(used, limit);
  if (state === "ok" || limit === null) return null;
  const [one, many] = NOUN[key];
  const noun = limit === 1 ? one : many;
  if (state === "at") {
    return {
      key, state, used, limit,
      title: limit === 1 ? `You've used the 1 ${noun} on your plan` : `You've used all ${limit} ${noun} on your plan`,
      body: `To add another, upgrade the plan or add more ${many} in Billing.`,
    };
  }
  const left = limit - used;
  return {
    key, state, used, limit,
    title: `${used} of ${limit} ${noun} used`,
    body: `${left} more ${left === 1 ? one : many} can be added on your plan.`,
  };
}

/**
 * The prompt for this workspace, or null when plan rules don't apply
 * (self-serve billing off, no subscription) or there is room. Call with the
 * tenant context bound (page guards do).
 */
export async function planLimitPrompt(tenantId: string, key: CountedLimit): Promise<LimitPrompt | null> {
  if (!selfServeBillingEnabled()) return null;
  const e = await tenantEntitlements(tenantId);
  if (!e || e[key] === null) return null;
  return limitPromptFor(key, await usageFor(tenantId, key), e[key]);
}
