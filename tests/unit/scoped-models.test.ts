import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  NULLABLE_SCOPED,
  SCOPE_EXEMPT,
  STRICT_SCOPED,
  UNSCOPED_CHILDREN, PLATFORM_GLOBAL,
} from "@/lib/db/scoped-models";

// QA-004: the schema is the source of truth. Every model that carries a
// tenantId must be guarded (STRICT/NULLABLE) or explicitly exempted with a reason.
const schema = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8").replace(/\r\n/g, "\n");
const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map((m) => {
  const t = m[2].match(/^\s+tenantId\s+String(\??)/m);
  return { name: m[1], tenantId: t ? (t[1] === "?" ? "nullable" : "required") : "none" };
});

describe("QA-004 tenant scoping covers the schema", () => {
  it("every tenant-bearing model is scoped or exempt with a reason", () => {
    const unclassified = models
      .filter((m) => m.tenantId !== "none")
      .filter((m) => !STRICT_SCOPED.has(m.name) && !NULLABLE_SCOPED.has(m.name) && !SCOPE_EXEMPT.has(m.name))
      .map((m) => m.name);
    expect(unclassified).toEqual([]);
  });

  it("STRICT models have a required tenantId and NULLABLE ones a nullable tenantId", () => {
    for (const m of models) {
      if (STRICT_SCOPED.has(m.name)) expect([m.name, m.tenantId]).toEqual([m.name, "required"]);
      if (NULLABLE_SCOPED.has(m.name)) expect([m.name, m.tenantId]).toEqual([m.name, "nullable"]);
    }
  });

  it("lists only name models that exist", () => {
    const names = new Set(models.map((m) => m.name));
    for (const n of [...STRICT_SCOPED, ...NULLABLE_SCOPED, ...SCOPE_EXEMPT.keys(), ...UNSCOPED_CHILDREN.keys()]) {
      expect(names.has(n), `${n} not in schema`).toBe(true);
    }
  });

  it("models without tenantId that hang off tenant data are tracked", () => {
    const known = new Set(["Tenant", "DemoRequest", "PlatformUser", "Permission", "PasswordHistory", "LoginAttempt", "ReservedSlug"]);
    const untracked = models
      .filter((m) => m.tenantId === "none" && !known.has(m.name) && !UNSCOPED_CHILDREN.has(m.name) && !PLATFORM_GLOBAL.has(m.name))
      .map((m) => m.name);
    expect(untracked).toEqual([]);
  });
});
