import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("DM-011 generated tenant references", () => {
  it("match prisma/schema.prisma (run node prisma/gen-tenant-refs.mjs after a schema change)", () => {
    expect(() => execFileSync(process.execPath, ["prisma/gen-tenant-refs.mjs", "--check"], { stdio: "pipe" })).not.toThrow();
  });
});
