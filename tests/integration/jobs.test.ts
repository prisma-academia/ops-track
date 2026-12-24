import { describe, expect, it, vi } from "vitest";
import { dueSlot } from "@/lib/jobs/schedule";
import { runDueJobs, type Job } from "@/lib/jobs/runner";
import { asPlatform, prisma, uniq } from "./helpers";

describe("ARCH-006 schedule maths", () => {
  it("daily slots use Lagos wall-clock time (UTC+1)", () => {
    const s = { kind: "daily", at: "06:00" } as const;
    expect(dueSlot(s, new Date("2027-01-01T04:59:00Z"), "Africa/Lagos")).toBeNull(); // 05:59 WAT
    expect(dueSlot(s, new Date("2027-01-01T05:00:00Z"), "Africa/Lagos")).toBe("2027-01-01"); // 06:00 WAT
    expect(dueSlot(s, new Date("2027-01-01T22:00:00Z"), "Africa/Lagos")).toBe("2027-01-01"); // 23:00 WAT, same local day
    expect(dueSlot(s, new Date("2027-01-01T23:30:00Z"), "Africa/Lagos")).toBeNull(); // 00:30 WAT on the 2nd: before 06:00
  });
  it("interval slots bucket by N minutes", () => {
    const a = dueSlot({ kind: "every", minutes: 5 }, new Date("2027-01-01T00:04:59Z"));
    const b = dueSlot({ kind: "every", minutes: 5 }, new Date("2027-01-01T00:05:00Z"));
    expect(a).not.toBe(b);
  });
});

describe("ARCH-006 job runner", () => {
  it("runs each slot once across concurrent workers and records the outcome", async () => {
    const name = uniq("job-");
    const run = vi.fn(async () => ({ purged: 3 }));
    const job: Job = { name, schedule: { kind: "daily", at: "00:00" }, run };
    const now = new Date("2027-03-03T10:00:00Z");
    const [a, b] = await Promise.all([asPlatform(() => runDueJobs([job], now)), asPlatform(() => runDueJobs([job], now))]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(a.length + b.length).toBe(1);
    const row = await asPlatform(() => prisma.jobRun.findFirstOrThrow({ where: { job: name } }));
    expect(row).toMatchObject({ slot: "2027-03-03", ok: true, report: { purged: 3 } });
    await asPlatform(() => runDueJobs([job], new Date("2027-03-03T18:00:00Z")));
    expect(run).toHaveBeenCalledTimes(1); // same day → same slot
  });

  it("records failures and skips disabled jobs", async () => {
    const name = uniq("job-");
    const boom: Job = { name, schedule: { kind: "every", minutes: 60 }, run: async () => { throw new Error("nope"); } };
    const off: Job = { name: uniq("off-"), schedule: { kind: "every", minutes: 60 }, enabled: () => false, run: vi.fn() };
    const r = await asPlatform(() => runDueJobs([boom, off], new Date("2027-03-03T10:00:00Z")));
    expect(r).toEqual([{ job: name, slot: expect.any(String), ok: false }]);
    expect((await asPlatform(() => prisma.jobRun.findFirstOrThrow({ where: { job: name } }))).error).toBe("nope");
  });
});
