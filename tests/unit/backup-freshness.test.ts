import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: {} }));

import { assessFreshness, findLatestBackup, rtoMinutes, runBackupFreshnessCheck, type ListPage } from "@/lib/ops/backups";

const now = new Date("2026-12-24T08:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const opts = { maxAgeHours: 26, minBytes: 1024 };

describe("OPS-008 backup freshness", () => {
  it("rates the newest backup", () => {
    expect(assessFreshness(null, now, opts)).toBe("missing");
    expect(assessFreshness({ key: "a.sql.gz", size: 5_000_000, lastModified: hoursAgo(7) }, now, opts)).toBe("fresh");
    expect(assessFreshness({ key: "a.sql.gz", size: 5_000_000, lastModified: hoursAgo(27) }, now, opts)).toBe("stale");
    expect(assessFreshness({ key: "a.sql.gz", size: 20, lastModified: hoursAgo(7) }, now, opts)).toBe("too_small");
  });

  it("finds the newest object across pages and skips folder markers", async () => {
    const pages: Record<string, Awaited<ReturnType<ListPage>>> = {
      first: { Contents: [{ Key: "prod/", LastModified: hoursAgo(1), Size: 0 }, { Key: "prod/a.sql.gz", LastModified: hoursAgo(50), Size: 9000 }], IsTruncated: true, NextContinuationToken: "t2" },
      t2: { Contents: [{ Key: "prod/b.sql.gz", LastModified: hoursAgo(3), Size: 9100 }], IsTruncated: false },
    };
    const { latest, seen } = await findLatestBackup(async (token) => pages[token ?? "first"]);
    expect(seen).toBe(2);
    expect(latest?.key).toBe("prod/b.sql.gz");
  });

  it("alerts P1 and fails the job when the backup is stale", async () => {
    const alert = vi.fn(async () => true);
    const list: ListPage = async () => ({ Contents: [{ Key: "prod/a.sql.gz", LastModified: hoursAgo(40), Size: 9000 }], IsTruncated: false });
    await expect(runBackupFreshnessCheck(now, list, alert)).rejects.toThrow(/backup_stale/);
    expect(alert).toHaveBeenCalledWith(expect.objectContaining({ priority: "P1" }));
  });

  it("does not alert when the backup is fresh", async () => {
    const alert = vi.fn(async () => true);
    const list: ListPage = async () => ({ Contents: [{ Key: "prod/a.sql.gz", LastModified: hoursAgo(2), Size: 9000 }], IsTruncated: false });
    const r = await runBackupFreshnessCheck(now, list, alert);
    expect(r.status).toBe("fresh");
    expect(alert).not.toHaveBeenCalled();
  });

  it("computes RTO in whole minutes", () => {
    expect(rtoMinutes(new Date("2026-12-24T10:00:00Z"), new Date("2026-12-24T11:34:20Z"))).toBe(94);
  });
});
