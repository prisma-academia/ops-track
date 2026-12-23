import { afterAll, describe, expect, it } from "vitest";
import { basePrisma } from "@/lib/db/base-client";
import { withTenantRls } from "@/lib/db/rls";
import { RLS_CONTEXTS } from "@/lib/db/rls-contexts";
import { runWithContext } from "@/lib/db/tenant-context";
import { clearFlag, setFlag } from "@/lib/ops/flags";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

/**
 * ARCH-012: composite tenant FKs and the RLS pilot.
 *
 * The test database user is normally a superuser, which bypasses RLS, so the
 * policy checks switch to a throwaway role without BYPASSRLS inside a
 * transaction (SET LOCAL ROLE), exactly as the `opstrack_app` runtime role
 * would see the tables.
 */
const PROBE_ROLE = "arch012_rls_probe";
const PILOT_TABLES = Object.values(RLS_CONTEXTS).flatMap((c) => [...c.tables]);

async function ensureProbeRole() {
  await basePrisma.$executeRawUnsafe(
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${PROBE_ROLE}') THEN CREATE ROLE ${PROBE_ROLE} NOLOGIN NOBYPASSRLS; END IF; END $$`,
  );
  await basePrisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${PROBE_ROLE}`);
  for (const t of PILOT_TABLES) await basePrisma.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE ON "${t}" TO ${PROBE_ROLE}`);
}

/** Run `sql` as the probe role with the given session settings; returns the rows. */
async function asProbe<T>(settings: { tenantId?: string; contexts?: string }, sql: string, ...values: unknown[]): Promise<T[]> {
  return basePrisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${PROBE_ROLE}`);
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${settings.tenantId ?? ""}, true), set_config('app.rls_contexts', ${settings.contexts ?? ""}, true)`;
    return tx.$queryRawUnsafe<T[]>(sql, ...values);
  });
}

async function messageFor(tenantId: string) {
  return asPlatform(() =>
    prisma.notificationMessage.create({
      data: { tenantId, module: "STATION", title: "Hello", body: "Pilot", channels: ["IN_APP"], audienceType: "ALL_MODULE_USERS", audienceIds: [] },
    }),
  );
}

describe("ARCH-012 composite tenant FKs", () => {
  it("refuses a child row that points at another tenant's parent", async () => {
    const a = await makeTenant("Walls A");
    const b = await makeTenant("Walls B");
    const msgB = await messageFor(b.id);
    // Platform context: the app guard lets this through; the database must not.
    await expect(
      asPlatform(() => prisma.notificationDelivery.create({ data: { tenantId: a.id, messageId: msgB.id, userId: uniq("u"), channel: "IN_APP" } })),
    ).rejects.toThrow();

    const clientB = await asPlatform(() => prisma.client.create({ data: { tenantId: b.id, email: `${uniq("c")}@example.com` } }));
    await expect(
      asPlatform(() =>
        prisma.clientInvoice.create({
          data: { tenantId: a.id, clientId: clientB.id, invoiceNumber: uniq("DRAFT-"), periodStart: new Date(), periodEnd: new Date(), totalAmount: 0 },
        }),
      ),
    ).rejects.toThrow();

    // Same tenant still works.
    const ok = await asPlatform(() => prisma.notificationDelivery.create({ data: { tenantId: b.id, messageId: msgB.id, userId: uniq("u"), channel: "IN_APP" } }));
    expect(ok.tenantId).toBe(b.id);
  });
});

describe("ARCH-012 RLS pilot", () => {
  afterAll(async () => {
    await basePrisma.$executeRawUnsafe(`DROP OWNED BY ${PROBE_ROLE}`).catch(() => undefined);
  });

  it("is a no-op until the context is switched on, then shows only the bound tenant", async () => {
    await ensureProbeRole();
    const a = await makeTenant("RLS A");
    const b = await makeTenant("RLS B");
    const ma = await messageFor(a.id);
    const mb = await messageFor(b.id);
    const sql = `SELECT id FROM notification_messages WHERE id IN ($1, $2)`;

    // Not opted in: every row visible, as before.
    expect(await asProbe({ tenantId: a.id }, sql, ma.id, mb.id)).toHaveLength(2);
    // Another context opted in: notifications still unaffected.
    expect(await asProbe({ tenantId: a.id, contexts: "ai" }, sql, ma.id, mb.id)).toHaveLength(2);
    // Opted in: only tenant A.
    const rows = await asProbe<{ id: string }>({ tenantId: a.id, contexts: "notifications" }, sql, ma.id, mb.id);
    expect(rows.map((r) => r.id)).toEqual([ma.id]);
    // Opted in without a tenant: fail closed.
    expect(await asProbe({ contexts: "notifications" }, sql, ma.id, mb.id)).toHaveLength(0);
  });

  it("refuses writes for another tenant when enforced", async () => {
    await ensureProbeRole();
    const a = await makeTenant("RLS W A");
    const b = await makeTenant("RLS W B");
    await expect(
      asProbe(
        { tenantId: a.id, contexts: "ai" },
        `INSERT INTO "AiInsight" (id, "tenantId", kind, "forDate", "factsJson", narrative, source) VALUES ($1, $2, 'brief', '2026-12-24', '{}', '{}', 'template') RETURNING id`,
        uniq("ins"),
        b.id,
      ),
    ).rejects.toThrow();
    const own = await asProbe<{ id: string }>(
      { tenantId: a.id, contexts: "ai" },
      `INSERT INTO "AiInsight" (id, "tenantId", kind, "forDate", "factsJson", narrative, source) VALUES ($1, $2, 'brief', '2026-12-24', '{}', '{}', 'template') RETURNING id`,
      uniq("ins"),
      a.id,
    );
    expect(own).toHaveLength(1);
  });

  it("perf: the policy helpers run once per statement (initPlan), not per row", async () => {
    await ensureProbeRole();
    const a = await makeTenant("RLS Perf");
    for (let i = 0; i < 20; i++) await messageFor(a.id);
    const plan = await asProbe<{ "QUERY PLAN": unknown }>(
      { tenantId: a.id, contexts: "notifications" },
      `EXPLAIN (FORMAT JSON) SELECT id FROM notification_messages WHERE "tenantId" = $1 ORDER BY "createdAt" DESC LIMIT 50`,
      a.id,
    );
    const text = JSON.stringify(plan);
    expect(text).toContain("InitPlan");
    const started = performance.now();
    await asProbe({ tenantId: a.id, contexts: "notifications" }, `SELECT id FROM notification_messages WHERE "tenantId" = $1 LIMIT 50`, a.id);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("withTenantRls passes the normal client through while the switch is off", async () => {
    const a = await makeTenant("RLS Helper");
    await messageFor(a.id);
    const ctx = { mode: "tenant-admin" as const, tenantId: a.id };
    const off = await runWithContext(ctx, () => withTenantRls("notifications", async (db) => ({ same: db === prisma, n: await db.notificationMessage.count() })));
    expect(off).toEqual({ same: true, n: 1 });

    await setFlag({ key: "rls_notifications", tenant: a.id, enabled: true, actorId: "test" });
    try {
      const on = await runWithContext(ctx, () => withTenantRls("notifications", async (db) => ({ same: db === prisma, n: await db.notificationMessage.count() })));
      expect(on).toEqual({ same: false, n: 1 });
    } finally {
      await clearFlag("rls_notifications", a.id);
    }
  });
});
