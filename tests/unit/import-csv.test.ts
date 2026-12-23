import { describe, expect, it } from "vitest";
import { parseCsv, templateCsv } from "@/lib/onboarding/imports";

describe("PLAT-003 CSV", () => {
  it("handles quotes, embedded commas and newlines, CRLF, BOM and semicolon files", () => {
    expect(parseCsv('\uFEFFcode,name\r\nKAN-01,"Zaria Road, Kano"\r\nKAN-02,"Gate ""B""\nannex"\r\n\r\n')).toEqual([["code", "name"], ["KAN-01", "Zaria Road, Kano"], ["KAN-02", 'Gate "B"\nannex']]);
    expect(parseCsv("code;name\nKAN-01;Zaria Road")).toEqual([["code", "name"], ["KAN-01", "Zaria Road"]]);
  });

  it("templates round-trip through the parser", () => {
    const rows = parseCsv(templateCsv("tanks"));
    expect(rows[0]).toEqual(["station_code", "tank_name", "product", "capacity_litres", "opening_litres"]);
    expect(rows).toHaveLength(2);
  });
});
