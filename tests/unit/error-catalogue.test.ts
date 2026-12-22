import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_CATALOGUE, statusForCode } from "@/lib/api/error-catalogue";

/** Every `new DomainError(status, "code"` in app/ and lib/ (multi-line aware). */
function thrownCodes(): { file: string; status: number; code: string; dynamic: boolean }[] {
  const found: { file: string; status: number; code: string; dynamic: boolean }[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "generated" && e.name !== "node_modules") walk(p);
      } else if (/\.tsx?$/.test(e.name)) {
        const src = readFileSync(p, "utf8");
        for (const m of src.matchAll(/new DomainError\(\s*(\d{3}),\s*(["`])([^"`]+)\2/g)) {
          found.push({ file: p, status: Number(m[1]), code: m[3], dynamic: m[2] === "`" });
        }
      }
    }
  };
  walk("app");
  walk("lib");
  return found;
}

describe("ARCH-002 error catalogue", () => {
  const thrown = thrownCodes();

  it("finds the throw sites", () => {
    expect(thrown.length).toBeGreaterThan(400);
  });

  it("lists every thrown code with the status it is thrown with", () => {
    const problems = thrown
      .filter((t) => !t.dynamic)
      .filter((t) => statusForCode(t.code) !== t.status)
      .map((t) => `${t.file}: ${t.status} "${t.code}" (catalogue: ${statusForCode(t.code) ?? "missing"})`);
    expect(problems).toEqual([]);
  });

  it("only builds dynamic codes from the OTP reasons", () => {
    const dynamic = thrown.filter((t) => t.dynamic).map((t) => `${t.status} ${t.code}`);
    for (const d of dynamic) expect(d).toMatch(/^401 otp_\$\{\w+\.reason\}$/);
    expect(statusForCode("otp_expired")).toBe(401);
    expect(statusForCode("otp_whatever")).toBeUndefined();
  });

  it("uses snake_case codes and real HTTP error statuses", () => {
    for (const [code, status] of Object.entries(ERROR_CATALOGUE)) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });
});
