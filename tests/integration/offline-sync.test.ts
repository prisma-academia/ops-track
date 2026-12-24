import { describe, expect, it, vi } from "vitest";
import type { TenantActor } from "@/lib/auth/permissions";

let actor: TenantActor | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { POST as sendCommands } from "@/app/api/tenant/sync/commands/route";
import { GET as pullChanges } from "@/app/api/tenant/sync/changes/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

// Two days back, so the day is never "in advance" whatever the clock says.
const DAY = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);

type Result = { clientCommandId: string; status: string; originalStatus?: string; data?: Record<string, Record<string, unknown>>; error?: { code: string; message: string }; current?: Record<string, unknown> };
type Change = { entity: string; id: string; op: string; data?: Record<string, unknown> };
type Page = { mode: string; changes: Change[]; cursor: string; hasMore: boolean };

async function setup() {
  const t = await makeTenant("Sync Fuels");
  return runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Katsina Road" } });
    const other = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Bauchi Road" } });
    const tank = await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33000, currentLiters: 20000 } });
    const pump = await prisma.pump.create({ data: { tenantId: t.id, stationId: station.id, tankId: tank.id, name: "Pump 1" } });
    const [n1, n2] = await Promise.all(["A", "B"].map((name) => prisma.nozzle.create({ data: { tenantId: t.id, pumpId: pump.id, name: `Nozzle ${name}` } })));
    await prisma.priceControl.create({ data: { tenantId: t.id, stationId: station.id, productType: "PMS", pricePerLiter: 900, effectiveFrom: new Date(Date.now() - 10 * 86_400_000) } });
    const current = await prisma.priceControl.create({ data: { tenantId: t.id, stationId: station.id, productType: "PMS", pricePerLiter: 950, effectiveFrom: new Date(Date.now() - 5 * 86_400_000) } });
    const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
    const shift = await prisma.shiftLog.create({ data: { tenantId: t.id, nozzleId: n1.id, attendantId: owner.id, openingMeter: 1000, shiftDate: new Date(`${DAY}T00:00:00Z`), openNozzleId: n1.id } });
    actor = { kind: "tenant", userId: owner.id, tenantId: t.id, isOwner: true, organizationId: null, activeModules: ["STATION"], permissions: new Set() };
    return { tenantId: t.id, station, other, tank, pump, n1, n2, currentPrice: current, shift, owner };
  });
}

const post = (body: unknown) => new Request("http://acme.opstrack.test/api/v1/tenant/sync/commands", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (qs: string) => new Request(`http://acme.opstrack.test/api/v1/tenant/sync/changes?${qs}`);

describe("ARCH-009 offline sync", () => {
  it("applies commands once, replays stored results, reports conflicts, and pages changes", async () => {
    const f = await setup();
    const inTenant = <T>(fn: () => Promise<T>) => runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, fn);
    const send = (commands: unknown[]) =>
      inTenant(async () => {
        const res = await sendCommands(post({ deviceId: "install-sync-01", commands }));
        const body = (await res.json()) as { data: { results: Result[] } | null; error: { code: string } | null };
        return { status: res.status, results: body.data?.results ?? [], error: body.error };
      });
    const pull = (qs: string) =>
      inTenant(async () => {
        const res = await pullChanges(get(qs));
        const body = (await res.json()) as { data: Page | null; error: { code: string } | null };
        return { status: res.status, page: body.data, error: body.error };
      });

    // Snapshot: the station's reference data and a cursor; prices in force only.
    const snap = await pull(`stationId=${f.station.id}`);
    expect(snap.status).toBe(200);
    expect(snap.page!.mode).toBe("snapshot");
    const kinds = (cs: Change[]) => cs.map((c) => c.entity).sort();
    expect(kinds(snap.page!.changes)).toEqual(["nozzle", "nozzle", "price", "pump", "shift", "tank"]);
    expect(snap.page!.changes.find((c) => c.entity === "price")).toMatchObject({ id: f.currentPrice.id, data: { pricePerLiter: 950 } });
    expect(snap.page!.changes.find((c) => c.entity === "nozzle")!.data).toMatchObject({ stationId: f.station.id, pumpId: f.pump.id });
    const cursor0 = snap.page!.cursor;

    // Open the day first; its id comes back for the next commands.
    const opened = await send([{ clientCommandId: "01JSYNCOPEN000000000000001", type: "day.open", occurredAt: `${DAY}T07:00:00+01:00`, payload: { stationId: f.station.id, businessDate: DAY } }]);
    expect(opened.status).toBe(200);
    expect(opened.results[0]).toMatchObject({ status: "applied", data: { day: { status: "OPEN", version: 1, businessDate: DAY } } });
    const dayId = opened.results[0].data!.day.id as string;

    const batch = [
      { clientCommandId: "01JSYNCCLOSE00000000000001", type: "day.transition", payload: { dayId, action: "start_close", expectedVersion: 1 } },
      { clientCommandId: "01JSYNCTENDER0000000000001", type: "tender.add", payload: { stationId: f.station.id, dayId, expectedVersion: 2, method: "CASH", amount: 150000, reference: "Till 1" } },
      { clientCommandId: "01JSYNCSHIFT00000000000001", type: "shift.close", payload: { stationId: f.station.id, shiftId: f.shift.id, closingMeter: 1400, declaredCash: 150000, declaredPos: 0, declaredTransfer: 0 } },
    ];
    const first = await send(batch);
    expect(first.results.map((r) => r.status)).toEqual(["applied", "applied", "applied"]);
    expect(first.results[0].data!.day).toMatchObject({ status: "CLOSING", version: 2 });
    expect(first.results[1].data!.tender).toMatchObject({ method: "CASH", amount: 150000 });
    expect(first.results[2].data!.shift).toMatchObject({ closingMeter: 1400, litersSold: 400 });

    // Replay: the same ids (payload keys in another order) return the stored results and change nothing.
    const again = await send([batch[0], { ...batch[1], payload: { amount: 150000, method: "CASH", reference: "Till 1", expectedVersion: 2, dayId, stationId: f.station.id } }, batch[2]]);
    expect(again.results.map((r) => [r.status, r.originalStatus])).toEqual([["duplicate", "applied"], ["duplicate", "applied"], ["duplicate", "applied"]]);
    expect(again.results[1].data).toEqual(first.results[1].data);
    await inTenant(async () => {
      expect(await prisma.stationDayTender.count({ where: { dayId } })).toBe(1);
      expect((await prisma.stationDay.findUniqueOrThrow({ where: { id: dayId } })).version).toBe(2);
    });

    // The same id for a different command is refused (and the original is kept).
    const reused = await send([{ ...batch[1], payload: { ...batch[1].payload, amount: 999 } }]);
    expect(reused.results[0]).toMatchObject({ status: "rejected", error: { code: "command_id_reused" } });

    // Conflicts: a stale version, a tender on a moved-on day, an already closed shift. The server's state wins and is returned.
    const conflicts = await send([
      { clientCommandId: "01JSYNCCANCEL0000000000001", type: "day.transition", payload: { dayId, action: "cancel_close", expectedVersion: 1 } },
      { clientCommandId: "01JSYNCTENDER0000000000002", type: "tender.add", payload: { stationId: f.station.id, dayId, expectedVersion: 1, method: "POS", amount: 5000 } },
      { clientCommandId: "01JSYNCSHIFT00000000000002", type: "shift.close", payload: { stationId: f.station.id, shiftId: f.shift.id, closingMeter: 1450, declaredCash: 0, declaredPos: 0, declaredTransfer: 0 } },
    ]);
    expect(conflicts.results.map((r) => r.status)).toEqual(["conflict", "conflict", "conflict"]);
    expect(conflicts.results[0]).toMatchObject({ error: { code: "stale_version" }, current: { entity: "station_day", id: dayId, status: "CLOSING", version: 2 } });
    expect(conflicts.results[1].current).toMatchObject({ entity: "station_day", version: 2 });
    expect(conflicts.results[2]).toMatchObject({ error: { code: "already_closed" }, current: { entity: "shift", closingMeter: 1400 } });
    await inTenant(async () => {
      const day = await prisma.stationDay.findUniqueOrThrow({ where: { id: dayId } });
      expect([day.status, day.version]).toEqual(["CLOSING", 2]);
      expect(await prisma.stationDayTender.count({ where: { dayId } })).toBe(1);
      expect(Number((await prisma.shiftLog.findUniqueOrThrow({ where: { id: f.shift.id } })).closingMeter)).toBe(1400);
    });
    // A conflict is stored too: resending it replays the same answer.
    expect((await send([{ clientCommandId: "01JSYNCCANCEL0000000000001", type: "day.transition", payload: { dayId, action: "cancel_close", expectedVersion: 1 } }])).results[0]).toMatchObject({ status: "duplicate", originalStatus: "conflict", current: { version: 2 } });

    // Rejections: unknown command, bad payload, a rule the service enforces.
    const rejected = await send([
      { clientCommandId: "01JSYNCUNKNOWN000000000001", type: "dip.teleport", payload: {} },
      { clientCommandId: "01JSYNCBADTENDER0000000001", type: "tender.add", payload: { stationId: f.station.id, dayId, method: "CASH", amount: -5 } },
      { clientCommandId: "01JSYNCBADSHIFT00000000001", type: "shift.close", payload: { stationId: f.other.id, shiftId: f.shift.id, closingMeter: 1, declaredCash: 0, declaredPos: 0, declaredTransfer: 0 } },
    ]);
    expect(rejected.results.map((r) => [r.status, r.error?.code])).toEqual([["rejected", "unknown_command"], ["rejected", "validation_error"], ["rejected", "not_found"]]);
    await inTenant(async () => {
      const stored = await prisma.syncCommand.findMany({ where: { tenantId: f.tenantId }, select: { status: true, deviceId: true } });
      expect(stored).toHaveLength(10);
      expect(stored.every((s) => s.deviceId === "install-sync-01")).toBe(true);
    });

    // Changes since the snapshot: more writes, another station's change left out, a deleted nozzle.
    await inTenant(async () => {
      await prisma.priceControl.create({ data: { tenantId: f.tenantId, stationId: f.station.id, productType: "PMS", pricePerLiter: 980 } });
      await prisma.tank.create({ data: { tenantId: f.tenantId, stationId: f.other.id, name: "AGO 1", productType: "AGO", capacity: 20000 } });
      await prisma.nozzle.delete({ where: { id: f.n2.id } });
    });
    const seen: Change[] = [];
    let cursor = cursor0;
    let pages = 0;
    for (;;) {
      const r = await pull(`stationId=${f.station.id}&since=${cursor}&limit=2`);
      expect(r.status).toBe(200);
      expect(r.page!.mode).toBe("changes");
      expect(r.page!.changes.length).toBeLessThanOrEqual(2);
      expect(BigInt(r.page!.cursor) >= BigInt(cursor)).toBe(true);
      seen.push(...r.page!.changes);
      cursor = r.page!.cursor;
      pages++;
      if (!r.page!.hasMore) break;
      expect(pages).toBeLessThan(20);
    }
    expect(pages).toBeGreaterThan(1);
    const lastOf = (entity: string, id?: string) => seen.filter((c) => c.entity === entity && (!id || c.id === id)).at(-1);
    expect(lastOf("station_day", dayId)).toMatchObject({ op: "upsert", data: { status: "CLOSING", version: 2 } });
    expect(lastOf("shift", f.shift.id)).toMatchObject({ op: "upsert", data: { closingMeter: 1400 } });
    expect(lastOf("price")).toMatchObject({ op: "upsert", data: { pricePerLiter: 980 } });
    expect(lastOf("nozzle", f.n2.id)).toMatchObject({ op: "delete" });
    expect(seen.some((c) => c.entity === "tank" && c.data?.stationId === f.other.id)).toBe(false);

    // Caught up: nothing new, same cursor.
    const idle = await pull(`stationId=${f.station.id}&since=${cursor}`);
    expect(idle.page).toMatchObject({ changes: [], cursor, hasMore: false });

    // Bad cursor and another tenant's station.
    expect((await pull(`stationId=${f.station.id}&since=abc`)).error?.code).toBe("invalid_cursor");
    const stranger = await setup();
    actor = { ...actor!, tenantId: f.tenantId };
    expect((await pull(`stationId=${stranger.station.id}`)).error?.code).toBe("not_found");
  });

  it("waits on a command still running and takes over one that was interrupted", async () => {
    const f = await setup();
    const inTenant = <T>(fn: () => Promise<T>) => runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, fn);
    const cmd = { clientCommandId: "01JSYNCRUNNING000000000001", type: "day.open", payload: { stationId: f.station.id, businessDate: DAY } };
    const send = () =>
      inTenant(async () => ((await (await sendCommands(post({ commands: [cmd] }))).json()) as { data: { results: Result[] } }).data.results[0]);
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(`{"payload":{"businessDate":${JSON.stringify(DAY)},"stationId":${JSON.stringify(f.station.id)}},"type":"day.open"}`).digest("hex");
    const row = await inTenant(() =>
      prisma.syncCommand.create({ data: { tenantId: f.tenantId, clientCommandId: cmd.clientCommandId, type: cmd.type, payloadHash: hash, payload: cmd.payload, actorId: f.owner.id } }),
    );
    expect(await send()).toMatchObject({ status: "in_progress" });
    await inTenant(() => prisma.syncCommand.update({ where: { id: row.id }, data: { receivedAt: new Date(Date.now() - 10 * 60_000) } }));
    expect(await send()).toMatchObject({ status: "applied", data: { day: { status: "OPEN" } } });
    expect(await send()).toMatchObject({ status: "duplicate", originalStatus: "applied" });
  });
});
