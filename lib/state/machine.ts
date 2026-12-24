import { DomainError } from "@/lib/api/domain-error";
import type { prisma } from "@/lib/db/client";
import { getContext } from "@/lib/db/tenant-context";

/**
 * ARCH-004: a small, typed state machine. Each action names the states it may
 * start from and the state it leads to. `contract()` lists them for docs and
 * contract tests, so the table in todov1/06 and the code can't drift silently.
 */
export type Transition<S extends string> = { from: readonly S[]; to: S; label: string };

export function defineMachine<S extends string, A extends string>(name: string, transitions: Record<A, Transition<S>>) {
  const actions = Object.keys(transitions) as A[];
  return {
    name,
    transitions,
    /** The state an action leads to, or 409 invalid_transition. */
    next(from: S, action: A): S {
      const t = transitions[action];
      if (!t) throw new DomainError(400, "validation_error", `Unknown action "${action}".`);
      if (!t.from.includes(from)) {
        throw new DomainError(409, "invalid_transition", `Can't ${t.label.toLowerCase()} while it is ${from.toLowerCase().replace(/_/g, " ")}.`);
      }
      return t.to;
    },
    can(from: S, action: A) {
      return transitions[action]?.from.includes(from) ?? false;
    },
    /** Actions available from a state, in declaration order. */
    allowed(from: S): A[] {
      return actions.filter((a) => transitions[a].from.includes(from));
    },
    contract(): Array<{ action: A; from: readonly S[]; to: S }> {
      return actions.map((action) => ({ action, from: transitions[action].from, to: transitions[action].to }));
    },
  };
}

type Tx = Pick<typeof prisma, "stateTransition">;

/** Append to the transition log; call inside the same transaction as the state change. */
export function recordTransition(
  tx: Tx,
  input: { tenantId: string; aggregateType: string; aggregateId: string; action: string; fromState: string | null; toState: string; actorId: string | null; reason?: string | null },
) {
  // ID-008: in a support session actorId is the user viewed as; the log id says who really acted.
  const impersonationId = getContext()?.impersonation?.id ?? null;
  return tx.stateTransition.create({ data: { ...input, reason: input.reason ?? null, impersonationId } });
}
