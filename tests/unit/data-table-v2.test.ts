import { describe, expect, it } from "vitest";
import { ariaSort, nextSort, pageWindow, parseTableState, tableQuery } from "@/lib/ui/table-state";
import { csvCell, csvFilename, csvLine, csvStreamResponse } from "@/lib/format/csv";
import { fitWithin, jpegName } from "@/lib/ui/image";

const opts = { sortable: ["name", "createdAt"] as const };

describe("UX-002 DataTable v2 URL state", () => {
  it("reads state from the URL and ignores what it can't use", () => {
    expect(parseTableState(new URLSearchParams("page=3&size=50&sort=name&dir=desc&q= abc "), opts)).toEqual({ page: 3, pageSize: 50, sort: "name", dir: "desc", q: "abc" });
    expect(parseTableState({ page: "-1", size: "7", sort: "password", dir: "sideways" }, opts)).toEqual({ page: 1, pageSize: 25, sort: null, dir: "asc", q: "" });
    expect(pageWindow({ page: 3, pageSize: 50, sort: null, dir: "asc", q: "" })).toEqual({ skip: 100, take: 50 });
  });

  it("sorts a new column ascending and flips the same column", () => {
    expect(nextSort({ sort: null, dir: "asc" }, "name")).toEqual({ sort: "name", dir: "asc" });
    expect(nextSort({ sort: "name", dir: "asc" }, "name")).toEqual({ sort: "name", dir: "desc" });
    expect(ariaSort({ sort: "name", dir: "desc" }, "name")).toBe("descending");
    expect(ariaSort({ sort: "name", dir: "desc" }, "createdAt")).toBe("none");
  });

  it("goes back to page 1 on a new sort, search or page size, and keeps filters", () => {
    expect(tableQuery("status=ACTIVE&page=4", { sort: "name", dir: "asc" })).toBe("?status=ACTIVE&sort=name&dir=asc");
    expect(tableQuery("page=4&q=old", { q: "" })).toBe("?");
    expect(tableQuery("status=ACTIVE", { page: 2 })).toBe("?status=ACTIVE&page=2");
    expect(tableQuery("page=2", { page: 1 })).toBe("?");
  });
});

describe("UX-002 CSV export", () => {
  it("quotes cells and neutralises formulas", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell(null)).toBe("");
    expect(csvCell(new Date("2026-12-23T10:00:00Z"))).toBe("2026-12-23T10:00:00.000Z");
    expect(csvLine(["a", 1, true])).toBe("a,1,true\r\n");
    expect(csvFilename("Trucks / All", new Date("2026-12-23T00:00:00Z"))).toBe("opstrack-trucks-all-2026-12-23.csv");
  });

  it("streams every row after the header", async () => {
    async function* rows() {
      yield ["a", 1];
      yield ["b", 2];
    }
    const res = csvStreamResponse("x.csv", ["name", "n"], rows());
    expect(res.headers.get("content-type")).toContain("text/csv");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM, for Excel
    expect(new TextDecoder().decode(bytes)).toBe("name,n\r\na,1\r\nb,2\r\n");
  });
});

describe("UX-002 CameraCapture sizing", () => {
  it("shrinks to 1,600 px on the long side and never enlarges", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(jpegName("pump-3.HEIC")).toBe("pump-3.jpg");
  });
});
