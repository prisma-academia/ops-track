import { describe, expect, it } from "vitest";
import { dipVolumes, litresAt, parseStrappingCsv, vcf15 } from "@/lib/station/strapping";

const CHART = "cm,litres\n0,0\n50,4000\n100,10000\n200,24000\n250,33000\n";

describe("STN-002 strapping charts", () => {
  it("parses CSV with a header, sorts, and rejects charts that don't climb", () => {
    expect(parseStrappingCsv(CHART)).toHaveLength(5);
    expect(parseStrappingCsv("100;10000\n0;0\n50;4000")).toEqual([[0, 0], [50, 4000], [100, 10000]]);
    expect(() => parseStrappingCsv("cm,litres\n0,0")).toThrow(/at least two/);
    expect(() => parseStrappingCsv("0,0\n50,4000\n60,3900")).toThrow(/must increase/);
    expect(() => parseStrappingCsv("0,0\n50,abc")).toThrow(/Row 2/);
  });

  it("interpolates between rows and refuses dips above the chart", () => {
    const pts = parseStrappingCsv(CHART);
    expect(litresAt(pts, 75)).toBe(7000);
    expect(litresAt(pts, 100)).toBe(10000);
    expect(litresAt(pts, 0)).toBe(0);
    expect(() => litresAt(pts, 251)).toThrow(/above the chart/);
  });

  it("corrects to 15 °C by product: warm petrol shrinks, LPG is left alone", () => {
    expect(vcf15("PMS", 15)).toBe(1);
    expect(vcf15("PMS", 30)).toBeCloseTo(0.9817, 3);
    expect(vcf15("AGO", 30)).toBeCloseTo(0.9874, 3);
    expect(vcf15("LPG", 30)).toBe(1);
    expect(vcf15("PMS", null)).toBe(1);
  });

  it("works out gross, water, net and litres at 15 °C from a dip", () => {
    const pts = parseStrappingCsv(CHART);
    const v = dipVolumes({ points: pts, product: "PMS", dipCm: 150, waterCm: 5, temperatureC: 30 });
    expect(v).toMatchObject({ grossLiters: 17000, waterLiters: 400, netLiters: 16600 });
    expect(v.liters15).toBeCloseTo(16600 * vcf15("PMS", 30), 1);
    expect(() => dipVolumes({ points: pts, product: "PMS", dipCm: 10, waterCm: 20 })).toThrow(/water dip/);
  });
});
