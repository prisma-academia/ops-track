import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { TestProject } from "vitest/node";

/**
 * QA-002: real Postgres for integration tests without Docker. PGlite (WASM
 * Postgres 17) with every migration applied, served over the wire protocol
 * so the app's normal Prisma + pg adapter connects to it unchanged.
 * Single connection: integration files run sequentially.
 */
export default async function setup(project: TestProject) {
  const db = await PGlite.create();
  const migDir = path.resolve(__dirname, "../../prisma/migrations");
  for (const d of fs.readdirSync(migDir).filter((d) => fs.statSync(path.join(migDir, d)).isDirectory()).sort()) {
    await db.exec(fs.readFileSync(path.join(migDir, d, "migration.sql"), "utf8"));
  }
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await server.start();
  const conn = server.getServerConn();
  project.provide("databaseUrl", `postgresql://postgres:postgres@${conn}/postgres?sslmode=disable`);
  return async () => {
    await server.stop();
    await db.close();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
