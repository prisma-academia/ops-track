import { inflateRawSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { buildZip, crc32 } from "@/lib/shared/zip";
import { exportCell, exportedModels, signExport, toCsv, verifyExportSignature } from "@/lib/tenant/export";

beforeAll(() => {
  process.env.SESSION_SECRET ??= "test-session-secret-0123456789";
});

describe("BIL-011 workspace export", () => {
  it("writes safe CSV cells and never exports secrets", () => {
    expect(exportCell(BigInt("123456789012345678"))).toBe("123456789012345678");
    expect(exportCell(new Date("2027-01-02T03:04:05Z"))).toBe("2027-01-02T03:04:05.000Z");
    expect(exportCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(exportCell('a,"b"')).toBe('"a,""b"""');
    const csv = toCsv([{ id: "u1", email: "a@example.com", passwordHash: "x", resetToken: "y" }]);
    expect(csv.split("\r\n")[0]).toBe("id,email");
    expect(csv).not.toContain("passwordHash");
  });

  it("leaves internal bookkeeping out and includes the audit log", () => {
    const models = exportedModels();
    expect(models).toContain("SalesLog");
    expect(models).toContain("ActivityLog");
    expect(models).not.toContain("WorkspaceExport");
    expect(models).not.toContain("SyncChange");
  });

  it("signed links check tenant, export and expiry", () => {
    const exp = Date.now() + 60_000;
    const sig = signExport("t1", "e1", exp);
    expect(verifyExportSignature("t1", "e1", exp, sig)).toBe(true);
    expect(verifyExportSignature("t2", "e1", exp, sig)).toBe(false);
    expect(verifyExportSignature("t1", "e2", exp, sig)).toBe(false);
    expect(verifyExportSignature("t1", "e1", exp, sig, exp + 1)).toBe(false);
  });

  it("builds a readable ZIP", () => {
    const zip = buildZip([{ name: "a.csv", data: "id\r\n1\r\n" }, { name: "data/b.json", data: "{}" }]);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(zip.readUInt32LE(end)).toBe(0x06054b50);
    expect(zip.readUInt16LE(end + 10)).toBe(2);
    const nameLen = zip.readUInt16LE(26);
    const packed = zip.readUInt32LE(18);
    const body = inflateRawSync(zip.subarray(30 + nameLen, 30 + nameLen + packed)).toString("utf8");
    expect(body).toBe("id\r\n1\r\n");
    expect(zip.readUInt32LE(14)).toBe(crc32(Buffer.from(body)));
  });
});
