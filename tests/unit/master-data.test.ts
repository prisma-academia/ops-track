import { describe, expect, it } from "vitest";
import { clusterSpellings, matchKey, sameKey } from "@/lib/fleet/master-data";

describe("DM-007 place names", () => {
  it("reduces spellings of one place to one key", () => {
    expect(matchKey("Kano Rd. Filling Stn")).toBe("kano road");
    expect(matchKey("KANO ROAD STATION")).toBe("kano road");
    expect(matchKey("  kano road ")).toBe("kano road");
    expect(matchKey("NNPC Depot, Kaduna")).toBe("nnpc kaduna");
    expect(matchKey("Depot")).toBe("depot"); // nothing but filler: keep the words
  });

  it("treats near spellings as the same place, but not short different names", () => {
    expect(sameKey("kano road", "kano raod")).toBe(true);
    expect(sameKey("zaria", "zaira")).toBe(true);
    expect(sameKey("jos", "kos")).toBe(false);
    expect(sameKey("kaduna", "katsina")).toBe(false);
  });

  it("clusters spellings, names each cluster by its most used spelling, and finds existing places", () => {
    const clusters = clusterSpellings(
      [
        { text: "Kano Rd Stn", trips: 3 },
        { text: "KANO ROAD STATION", trips: 9 },
        { text: "kano raod", trips: 1 },
        { text: "Zaria Mega Station", trips: 4 },
        { text: "Katsina", trips: 2 },
      ],
      [{ id: "loc-zaria", matchKey: "zaria", aliases: [] }],
    );
    expect(clusters.map((c) => [c.name, c.trips, c.spellings.length, c.existingLocationId])).toEqual([
      ["KANO ROAD STATION", 13, 3, null],
      ["Zaria Mega Station", 4, 1, "loc-zaria"],
      ["Katsina", 2, 1, null],
    ]);
  });
});
