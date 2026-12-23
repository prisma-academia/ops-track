import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { LocationKind, ProductType } from "@/lib/generated/prisma/client";

/**
 * DM-007: places, lanes and rate cards as master data.
 *
 * Older trips carry destinations and depots as free text ("Kano Rd Stn",
 * "KANO ROAD STATION", "kano road"). `matchKey` is how those spellings are
 * recognised as one place: lower case, punctuation dropped, filler words
 * (station, depot, filling, ltd …) removed and common abbreviations expanded.
 * Spellings within a small edit distance of each other cluster too.
 */
type Db = Pick<typeof prisma, "location" | "depot" | "lane" | "rateCard">;

const FILLER = new Set(["station", "stn", "filling", "fuel", "depot", "dpt", "ltd", "limited", "plc", "nig", "nigeria", "the", "and", "co", "company", "petroleum", "oil", "energy", "mega", "retail", "outlet"]);
const EXPAND: Record<string, string> = { rd: "road", st: "street", ave: "avenue", expy: "expressway", expwy: "expressway", jn: "junction", jct: "junction", jnc: "junction", mkt: "market", gra: "gra" };

export function matchKey(name: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => EXPAND[w] ?? w);
  const kept = words.filter((w) => !FILLER.has(w));
  return (kept.length ? kept : words).join(" ");
}

/** Edit distance where swapping two neighbouring letters counts as one edit (optimal string alignment), stopping early past `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      best = Math.min(best, d[i][j]);
    }
    if (best > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** Two keys are the same place if equal, or close for their length (1 edit under 8 letters, 2 above). */
export function sameKey(a: string, b: string): boolean {
  if (a === b) return true;
  const allowed = Math.min(a.length, b.length) < 8 ? 1 : 2;
  return Math.min(a.length, b.length) >= 4 && editDistance(a, b, allowed) <= allowed;
}

export type Cluster = { key: string; name: string; spellings: { text: string; trips: number }[]; trips: number; existingLocationId: string | null };

/**
 * Group spellings into places. The most used spelling names the cluster.
 * A cluster that matches an existing location (by key or alias) points at it.
 */
export function clusterSpellings(counts: { text: string; trips: number }[], existing: { id: string; matchKey: string; aliases: string[] }[] = []): Cluster[] {
  const clusters: (Cluster & { keys: string[] })[] = [];
  const sorted = [...counts].filter((c) => c.text.trim()).sort((a, b) => b.trips - a.trips || a.text.localeCompare(b.text));
  for (const c of sorted) {
    const key = matchKey(c.text);
    const hit = clusters.find((cl) => cl.keys.some((k) => sameKey(k, key)));
    if (hit) {
      hit.spellings.push({ text: c.text.trim(), trips: c.trips });
      hit.trips += c.trips;
      if (!hit.keys.includes(key)) hit.keys.push(key);
    } else {
      clusters.push({ key, keys: [key], name: c.text.trim(), spellings: [{ text: c.text.trim(), trips: c.trips }], trips: c.trips, existingLocationId: null });
    }
  }
  for (const cl of clusters) {
    const loc = existing.find((l) => cl.keys.some((k) => sameKey(k, l.matchKey) || l.aliases.some((a) => sameKey(k, matchKey(a)))));
    cl.existingLocationId = loc?.id ?? null;
  }
  return clusters.map(({ keys: _keys, ...rest }) => (void _keys, rest));
}

/** The free-text destinations and source depots on this tenant's trips, clustered. */
export async function proposeClusters(tenantId: string) {
  const [dest, depots, locations] = await Promise.all([
    prisma.transport.groupBy({ by: ["destination"], where: { tenantId, destinationLocationId: null }, _count: { _all: true } }),
    prisma.order.groupBy({ by: ["sourceDepot"], where: { tenantId, sourceDepot: { not: null } }, _count: { _all: true } }),
    prisma.location.findMany({ where: { tenantId }, select: { id: true, matchKey: true, aliases: true } }),
  ]);
  return {
    destinations: clusterSpellings(dest.map((d) => ({ text: d.destination, trips: d._count._all })), locations),
    depots: clusterSpellings(depots.map((d) => ({ text: d.sourceDepot ?? "", trips: d._count._all })), locations),
  };
}

/** The location a name refers to (key, near spelling or alias), without creating one. */
export async function findLocation(db: Db, tenantId: string, rawName: string) {
  const name = rawName.trim();
  if (!name) return null;
  const key = matchKey(name);
  const exact = await db.location.findUnique({ where: { tenantId_matchKey: { tenantId, matchKey: key } } });
  if (exact) return exact;
  const candidates = await db.location.findMany({ where: { tenantId, active: true }, select: { id: true, matchKey: true, aliases: true } });
  const near = candidates.find((l) => sameKey(key, l.matchKey) || l.aliases.some((a) => matchKey(a) === key));
  return near ? db.location.findUniqueOrThrow({ where: { id: near.id } }) : null;
}

/** Find the location for a name (key or alias), or create one. New trips always end up linked to a location. */
export async function resolveLocation(db: Db, input: { tenantId: string; name: string; kind?: LocationKind }) {
  const name = input.name.trim();
  if (!name) throw new DomainError(400, "validation_error", "A place name is required.");
  const key = matchKey(name);
  const found = await findLocation(db, input.tenantId, name);
  if (found) return found;
  const depot = input.kind === "DEPOT" ? await db.depot.findFirst({ where: { tenantId: input.tenantId, name: { equals: name, mode: "insensitive" } }, select: { id: true } }) : null;
  return db.location.upsert({
    where: { tenantId_matchKey: { tenantId: input.tenantId, matchKey: key } },
    update: {},
    create: { tenantId: input.tenantId, name, matchKey: key, kind: input.kind ?? "OTHER", aliases: [name], depotId: depot?.id ?? null },
  });
}

/** The lane between two locations, if one is set up. */
export function findLane(db: Db, tenantId: string, originId: string | null, destinationId: string | null) {
  if (!originId || !destinationId) return Promise.resolve(null);
  return db.lane.findUnique({ where: { tenantId_originId_destinationId: { tenantId, originId, destinationId } } });
}

/**
 * DM-007: what dispatch should offer for a trip from `origin` to
 * `destination` (free text as typed, matched like any other place name):
 * the lane between the two places and the rate in force on it, or nulls.
 */
export async function suggestRate(db: Db, input: { tenantId: string; origin?: string | null; destination: string; transporterId?: string | null; productType?: ProductType | null; at?: Date }) {
  const [origin, destination] = await Promise.all([input.origin ? findLocation(db, input.tenantId, input.origin) : null, findLocation(db, input.tenantId, input.destination)]);
  const lane = await findLane(db, input.tenantId, origin?.id ?? null, destination?.id ?? null);
  const card = lane ? await rateFor(db, { tenantId: input.tenantId, laneId: lane.id, transporterId: input.transporterId, productType: input.productType, at: input.at }) : null;
  return {
    origin: origin ? { id: origin.id, name: origin.name } : null,
    destination: destination ? { id: destination.id, name: destination.name } : null,
    lane: lane ? { id: lane.id, distanceKm: lane.distanceKm === null ? null : Number(lane.distanceKm), standardTransitHours: lane.standardTransitHours === null ? null : Number(lane.standardTransitHours) } : null,
    rate: card ? { id: card.id, ratePerLiter: Number(card.ratePerLiter), transporterSpecific: card.transporterId !== null, productSpecific: card.productType !== null, effectiveFrom: card.effectiveFrom.toISOString().slice(0, 10) } : null,
  };
}

/** The rate in force on a lane for a transporter and product: a transporter's own card beats the default, a product card beats an any-product card. */
export async function rateFor(db: Db, input: { tenantId: string; laneId: string; transporterId?: string | null; productType?: ProductType | null; at?: Date }) {
  const at = input.at ?? new Date();
  const cards = await db.rateCard.findMany({
    where: {
      tenantId: input.tenantId,
      laneId: input.laneId,
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }],
      transporterId: input.transporterId ? { in: [input.transporterId] } : null,
    },
    orderBy: { effectiveFrom: "desc" },
  });
  const fallback = input.transporterId
    ? await db.rateCard.findMany({ where: { tenantId: input.tenantId, laneId: input.laneId, transporterId: null, effectiveFrom: { lte: at }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: at } }] }, orderBy: { effectiveFrom: "desc" } })
    : [];
  const score = (c: { transporterId: string | null; productType: ProductType | null }) => (c.transporterId ? 2 : 0) + (c.productType ? 1 : 0);
  const usable = [...cards, ...fallback].filter((c) => !c.productType || c.productType === input.productType);
  return usable.sort((a, b) => score(b) - score(a) || b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null;
}

/**
 * Apply a reviewed clustering: each cluster becomes (or joins) a location,
 * every spelling is kept as an alias, and the trips that used those
 * spellings are linked to it.
 */
export async function applyClusters(input: { tenantId: string; kind: LocationKind; clusters: { name: string; spellings: string[]; locationId?: string | null }[] }) {
  return prisma.$transaction(async (tx) => {
    let locations = 0, trips = 0;
    for (const c of input.clusters) {
      const spellings = [...new Set([c.name, ...c.spellings].map((s) => s.trim()).filter(Boolean))];
      let loc = c.locationId ? await tx.location.findFirst({ where: { id: c.locationId, tenantId: input.tenantId } }) : null;
      if (c.locationId && !loc) throw new DomainError(404, "not_found", "Location not found.");
      loc ??= await resolveLocation(tx as unknown as Db, { tenantId: input.tenantId, name: c.name, kind: input.kind });
      const aliases = [...new Set([...loc.aliases, ...spellings])];
      await tx.location.update({ where: { id: loc.id }, data: { aliases } });
      locations += 1;
      if (input.kind === "DEPOT") {
        const orders = await tx.order.findMany({ where: { tenantId: input.tenantId, sourceDepot: { in: spellings } }, select: { id: true } });
        const r = await tx.transport.updateMany({ where: { tenantId: input.tenantId, orderId: { in: orders.map((o) => o.id) }, originLocationId: null }, data: { originLocationId: loc.id } });
        trips += r.count;
      } else {
        const r = await tx.transport.updateMany({ where: { tenantId: input.tenantId, destination: { in: spellings }, destinationLocationId: null }, data: { destinationLocationId: loc.id } });
        trips += r.count;
      }
    }
    return { locations, trips };
  });
}
