import { build } from "esbuild";
import { describe, expect, it } from "vitest";

/**
 * The worker image ships the web app's traced standalone node_modules, which
 * do not contain `next/server` or `next/headers` entry points. The worker must
 * therefore never load Next.js at module load time (only lazily, in code paths
 * the worker does not run). Staging crashed with MODULE_NOT_FOUND before this.
 */
describe("worker bundle", () => {
  it("has no static imports of next/*", async () => {
    const r = await build({
      entryPoints: ["worker/index.ts"],
      bundle: true,
      platform: "node",
      format: "cjs",
      write: false,
      metafile: true,
      logLevel: "silent",
      external: ["pino", "next", "react", "react-dom", "@aws-sdk/client-s3", "argon2", "ioredis", "pg-native"],
      define: { "import.meta.url": "__u" },
    });
    const offenders = Object.entries(r.metafile.inputs).flatMap(([file, v]) =>
      v.imports.filter((i) => i.external && /^next(\/|$)/.test(i.path) && i.kind !== "dynamic-import").map((i) => `${file} -> ${i.path}`),
    );
    expect(offenders).toEqual([]);
  }, 60_000);
});
