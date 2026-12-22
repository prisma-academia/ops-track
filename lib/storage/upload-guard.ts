import { DomainError } from "@/lib/api/domain-error";

/**
 * H-11: never buffer more than the limit. A declared Content-Length over the
 * limit is refused before reading; a chunked body is counted while streaming
 * and cut off as soon as it passes the limit.
 */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export async function readBodyLimited(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > limit) throw tooLarge(limit);
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge(limit);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function tooLarge(limit: number) {
  const mb = Math.floor((limit - MULTIPART_OVERHEAD_BYTES) / (1024 * 1024));
  return new DomainError(413, "file_too_large", `File must be ${mb} MB or smaller.`);
}

/** Content type from the file's first bytes; the browser-declared type is not trusted. */
export function sniffReceiptType(head: Uint8Array): string | null {
  const b = (i: number) => head[i];
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46) return "application/pdf"; // %PDF
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  if (head.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}
