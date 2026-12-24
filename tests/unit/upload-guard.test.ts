import { describe, expect, it } from "vitest";
import { readBodyLimited, sniffReceiptType } from "@/lib/storage/upload-guard";

function streamOf(chunks: number[], size: number) {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (pulled >= chunks.length) return c.close();
      pulled++;
      c.enqueue(new Uint8Array(size));
    },
  }, { highWaterMark: 0 }); // no read-ahead: every pull is a read by the code under test
  return { stream, pulled: () => pulled };
}

describe("H-11 upload body limit", () => {
  it("refuses a declared Content-Length over the limit without reading", async () => {
    const { stream, pulled } = streamOf([1, 1, 1], 10);
    const req = new Request("https://x/upload", { method: "POST", body: stream, headers: { "content-length": "5000" }, duplex: "half" } as RequestInit);
    await expect(readBodyLimited(req, 1000)).rejects.toMatchObject({ status: 413, code: "file_too_large" });
    expect(pulled()).toBe(0);
  });

  it("stops reading a chunked body as soon as it passes the limit", async () => {
    const { stream, pulled } = streamOf(Array(100).fill(1), 100);
    const req = new Request("https://x/upload", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    await expect(readBodyLimited(req, 250)).rejects.toMatchObject({ status: 413 });
    expect(pulled()).toBeLessThan(10);
  });

  it("returns the bytes when under the limit", async () => {
    const req = new Request("https://x/upload", { method: "POST", body: "hello" });
    expect(new TextDecoder().decode(await readBodyLimited(req, 100))).toBe("hello");
  });
});

describe("H-11 file type from content, not label", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...Array(16).fill(0)]);
  it.each([
    [bytes(0x89, 0x50, 0x4e, 0x47), "image/png"],
    [bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"],
    [new TextEncoder().encode("%PDF-1.7 ....."), "application/pdf"],
    [new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "), "image/webp"],
    [new TextEncoder().encode("<html><script>"), null],
    [new TextEncoder().encode("<svg onload=x>"), null],
  ])("%#", (head, type) => {
    expect(sniffReceiptType(head)).toBe(type);
  });
});
