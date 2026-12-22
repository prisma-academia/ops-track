import { describe, expect, it } from "vitest";
import { accessFor, InvalidTransitionError, tick, transition, type SubSnapshot } from "@/lib/billing/lifecycle";

const D = (s: string) => new Date(s);
const base: SubSnapshot = { status: "TRIALING", trialEndsAt: D("2027-01-15T00:00:00Z"), currentPeriodEnd: null, graceEndsAt: null, cancelAtPeriodEnd: false };

function runTicks(s: SubSnapshot, now: Date) {
  let cur = { ...s };
  const path: string[] = [];
  for (let r = tick(cur, now); r; r = tick(cur, now)) {
    path.push(r.status);
    cur = { ...cur, status: r.status, graceEndsAt: r.graceEndsAt === undefined ? cur.graceEndsAt : r.graceEndsAt };
  }
  return { cur, path };
}

describe("BIL-012 lifecycle: time transitions", () => {
  it("trial runs until trialEndsAt, then read-only, then cancelled after 30 days", () => {
    expect(tick(base, D("2027-01-14T23:59:59Z"))).toBeNull();
    expect(tick(base, D("2027-01-15T00:00:00Z"))?.status).toBe("TRIAL_EXPIRED");
    expect(runTicks(base, D("2027-02-14T00:00:00Z")).path).toEqual(["TRIAL_EXPIRED", "CANCELLED"]);
  });
  it("unpaid renewal: ACTIVE → PAST_DUE (7-day grace) → SUSPENDED → CANCELLED (60 days)", () => {
    const active: SubSnapshot = { ...base, status: "ACTIVE", currentPeriodEnd: D("2027-03-01T00:00:00Z") };
    const r = tick(active, D("2027-03-01T00:00:00Z"));
    expect(r).toMatchObject({ status: "PAST_DUE", graceEndsAt: D("2027-03-08T00:00:00Z") });
    expect(runTicks(active, D("2027-03-08T00:00:00Z")).path).toEqual(["PAST_DUE", "SUSPENDED"]);
    expect(runTicks(active, D("2027-05-07T00:00:00Z")).path).toEqual(["PAST_DUE", "SUSPENDED", "CANCELLED"]);
  });
  it("cancel at period end goes straight to CANCELLED", () => {
    const s: SubSnapshot = { ...base, status: "ACTIVE", currentPeriodEnd: D("2027-03-01T00:00:00Z"), cancelAtPeriodEnd: true };
    expect(tick(s, D("2027-03-01T00:00:01Z"))?.status).toBe("CANCELLED");
  });
  it("a long outage catches up deterministically (idempotent ticks)", () => {
    const { cur } = runTicks(base, D("2030-01-01T00:00:00Z"));
    expect(cur.status).toBe("CANCELLED");
    expect(tick(cur, D("2030-01-01T00:00:00Z"))).toBeNull();
  });
});

describe("BIL-012 lifecycle: events", () => {
  it("payment reactivates from every unpaid state", () => {
    for (const s of ["TRIALING", "TRIAL_EXPIRED", "PAST_DUE", "SUSPENDED", "CANCELLED"] as const) {
      expect(transition(s, "INVOICE_PAID")).toBe("ACTIVE");
    }
  });
  it("rejects nonsense transitions", () => {
    expect(() => transition("CANCELLED", "OWNER_CANCEL")).toThrow(InvalidTransitionError);
    expect(() => transition("TRIALING", "OWNER_UNDO_CANCEL")).toThrow(InvalidTransitionError);
  });
});

describe("BIL-012 access per state", () => {
  const now = D("2027-03-09T00:00:00Z");
  it("full while trialing, active or past due (with banner)", () => {
    expect(accessFor(base, now).access).toBe("full");
    expect(accessFor({ ...base, status: "PAST_DUE" }, now)).toMatchObject({ access: "full", banner: { tone: "warning" } });
  });
  it("read-only after trial; billing-only when cancelled", () => {
    expect(accessFor({ ...base, status: "TRIAL_EXPIRED" }, now).access).toBe("read_only");
    expect(accessFor({ ...base, status: "CANCELLED" }, now).access).toBe("billing_only");
  });
  it("suspended keeps field capture open for 48 h", () => {
    const s: SubSnapshot = { ...base, status: "SUSPENDED", graceEndsAt: D("2027-03-08T00:00:00Z") };
    expect(accessFor(s, now).captureUntil?.toISOString()).toBe("2027-03-10T00:00:00.000Z");
    expect(accessFor(s, D("2027-03-10T00:00:01Z")).captureUntil).toBeUndefined();
  });
});
