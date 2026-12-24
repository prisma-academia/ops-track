import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { POST as createTransports } from "@/app/api/tenant/fleet/transports/route";
import { GET as listLocations, POST as addLocation } from "@/app/api/tenant/fleet/locations/route";
import { GET as proposals, POST as applyClusters } from "@/app/api/tenant/fleet/locations/clusters/route";
import { POST as addLane } from "@/app/api/tenant/fleet/lanes/route";
import { GET as rateNow, POST as addRate } from "@/app/api/tenant/fleet/lanes/[id]/rate-cards/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

type Json = { data: Record<string, unknown> & { transports?: { id: string }[] }; error: { code: string } | null };
const req = (method: string, body?: unknown, qs = "") => new Request(`http://places.opstrack.test/x${qs}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const call = async (res: Promise<Response> | Response) => { const r = await res; return { status: r.status, json: (await r.json()) as Json }; };

describe("DM-007 master data: places, lanes, rate cards", () => {
  it("links new trips to places, clusters older free text, and prices lanes by rate card", async () => {
    const t = await makeTenant("Places Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["FLEET"], organizationId: null };
      const transporter = await prisma.transporter.create({ data: { tenantId: t.id, name: "Own fleet" } });
      const truck = await prisma.truck.create({ data: { tenantId: t.id, transporterId: transporter.id, name: uniq("KAN-"), capacityLiters: 45_000 } });
      const order = await prisma.order.create({ data: { tenantId: t.id, productType: "PMS", litersOrdered: 45_000, status: "CONFIRMED", reference: uniq("PO-"), sourceDepot: "NNPC Depot Kaduna" } });

      // Older trips, typed by hand.
      const old = (destination: string) => prisma.transport.create({ data: { tenantId: t.id, orderId: order.id, destination, ratePerLiter: 5, litersCarried: 1000, status: "COMPLETED" } });
      for (const d of ["KANO ROAD STATION", "KANO ROAD STATION", "Kano Rd Stn", "kano raod", "Zaria Mega Station"]) await old(d);

      // Clusters: three spellings of Kano Road, one Zaria; the depot from the order.
      const p = await call(proposals(req("GET")));
      const dest = p.json.data.destinations as { name: string; trips: number; spellings: { text: string }[] }[];
      expect(dest.map((c) => [c.name, c.trips])).toEqual([["KANO ROAD STATION", 4], ["Zaria Mega Station", 1]]);
      expect((p.json.data.depots as { name: string }[]).map((c) => c.name)).toEqual(["NNPC Depot Kaduna"]);

      const applied = await call(applyClusters(req("POST", { kind: "STATION", clusters: dest.map((c) => ({ name: c.name, spellings: c.spellings.map((s) => s.text) })) })));
      expect(applied.json.data).toEqual({ locations: 2, trips: 5 });
      const depot = await call(applyClusters(req("POST", { kind: "DEPOT", clusters: [{ name: "NNPC Depot Kaduna", spellings: [] }] })));
      expect(depot.json.data).toEqual({ locations: 1, trips: 5 });
      expect((await call(proposals(req("GET")))).json.data.destinations).toEqual([]);

      // A duplicate spelling is refused as a new place.
      expect((await call(addLocation(req("POST", { name: "Kano Rd. Station" })))).json.error?.code).toBe("location_exists");

      // New trip typed "Kano Road" lands on the existing place, with the order's depot as origin.
      const trip = await call(createTransports(req("POST", { orderId: order.id, assignments: [{ transporterId: transporter.id, truckId: truck.id, destination: "Kano Road", ratePerLiter: 6, litersCarried: 30_000 }] })));
      expect(trip.status).toBe(200);
      const created = await prisma.transport.findUniqueOrThrow({ where: { id: trip.json.data.transports![0].id } });
      const locs = (await call(listLocations(req("GET")))).json.data.locations as { id: string; name: string; kind: string }[];
      const kano = locs.find((l) => l.name === "KANO ROAD STATION")!;
      const kaduna = locs.find((l) => l.kind === "DEPOT")!;
      expect([created.destinationLocationId, created.originLocationId, created.laneId]).toEqual([kano.id, kaduna.id, null]);

      // A lane picks up the trips already run on it.
      const lane = await call(addLane(req("POST", { originId: kaduna.id, destinationId: kano.id, distanceKm: 260, standardTransitHours: 6 })));
      expect(lane.status).toBe(201);
      expect(lane.json.data.tripsLinked).toBe(5);
      expect((await call(addLane(req("POST", { originId: kaduna.id, destinationId: kano.id })))).json.error?.code).toBe("lane_exists");
      const laneId = (lane.json.data.lane as { id: string }).id;
      const ctx = { params: Promise.resolve({ id: laneId }) };

      // Rate cards: the default, a transporter's own, a PMS-only; a newer default closes the old one.
      expect((await call(addRate(req("POST", { ratePerLiter: 5.5, effectiveFrom: "2026-01-01" }), ctx))).status).toBe(201);
      await call(addRate(req("POST", { ratePerLiter: 6, transporterId: transporter.id, effectiveFrom: "2026-06-01" }), ctx));
      await call(addRate(req("POST", { ratePerLiter: 6.4, transporterId: transporter.id, productType: "PMS", effectiveFrom: "2026-06-01" }), ctx));
      expect((await call(addRate(req("POST", { ratePerLiter: 5.8, effectiveFrom: "2026-01-01" }), ctx))).json.error?.code).toBe("rate_card_overlap");
      await call(addRate(req("POST", { ratePerLiter: 5.8, effectiveFrom: "2026-09-01" }), ctx));

      const rate = async (qs: string) => Number(((await call(rateNow(req("GET", undefined, qs), ctx))).json.data.rate as { ratePerLiter: string } | null)?.ratePerLiter ?? NaN);
      expect(await rate(`?transporterId=${transporter.id}&productType=PMS&on=2026-10-01`)).toBe(6.4);
      expect(await rate(`?transporterId=${transporter.id}&productType=AGO&on=2026-10-01`)).toBe(6);
      expect(await rate(`?productType=AGO&on=2026-10-01`)).toBe(5.8);
      expect(await rate(`?on=2026-03-01`)).toBe(5.5);
    });
  });
});
