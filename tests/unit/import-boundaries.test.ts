import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";

/** ARCH-003: the import boundaries in eslint/boundary-rules.mjs, through the real config. */
const eslint = new ESLint({ cwd: process.cwd() });
const restricted = async (filePath: string, code: string) => {
  const [res] = await eslint.lintText(code, { filePath });
  return res.messages.filter((m) => m.ruleId === "@typescript-eslint/no-restricted-imports").length;
};

describe("ARCH-003 import boundaries", () => {
  it("keeps lib below the UI and the raw clients inside lib/db", async () => {
    expect(await restricted("lib/fleet/x.ts", `import { a } from "@/app/admin/thing";\nexport const b = a;\n`)).toBe(1);
    expect(await restricted("lib/fleet/x.ts", `import type { A } from "@/app/admin/thing";\nexport type B = A;\n`)).toBe(0);
    expect(await restricted("app/api/x/route.ts", `import { rawPrisma } from "@/lib/db/raw-client";\nexport const c = rawPrisma;\n`)).toBe(1);
    expect(await restricted("lib/db/extension.ts", `import { basePrisma } from "@/lib/db/base-client";\nexport const c = basePrisma;\n`)).toBe(0);
    expect(await restricted("lib/fleet/x.ts", `import { PrismaClient } from "@/lib/generated/prisma/client";\nexport const c = new PrismaClient();\n`)).toBe(1);
    expect(await restricted("lib/fleet/x.ts", `import { Prisma } from "@/lib/generated/prisma/client";\nexport const d = Prisma.Decimal;\n`)).toBe(0);
  }, 60_000);

  it("keeps components away from the database and pure rules away from Next.js", async () => {
    expect(await restricted("components/x.tsx", `import { prisma } from "@/lib/db/client";\nexport const p = prisma;\n`)).toBe(1);
    expect(await restricted("lib/ledger/posting-rules.ts", `import { prisma } from "@/lib/db/client";\nexport const p = prisma;\n`)).toBe(1);
    expect(await restricted("lib/shared/x.ts", `import { headers } from "next/headers";\nexport const h = headers;\n`)).toBe(1);
  }, 60_000);

  it("UX-001: no text below 12 px in app and component markup", async () => {
    const [res] = await eslint.lintText(`export const A = () => <p className="sm:text-[10px] text-[11px]">x</p>;\nexport const B = () => <p className="text-xs text-[13px]">x</p>;\n`, { filePath: "components/x.tsx" });
    expect(res.messages.filter((m) => m.ruleId === "no-restricted-syntax").map((m) => m.line)).toEqual([1]);
  }, 60_000);
});
