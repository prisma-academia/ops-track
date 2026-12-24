import { AsyncLocalStorage } from "node:async_hooks";

/**
 * UX-002: CSV export of a table's **full** result, streamed so memory stays
 * flat however many rows match (11 §5.2, DataTable v2). Cells that start with
 * = + - @ are neutralised so a spreadsheet won't run them as formulas.
 */

/** Hard stop for one export; narrow the filters for more. */
export const CSV_EXPORT_MAX_ROWS = 100_000;

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(cells: readonly unknown[]): string {
  return cells.map(csvCell).join(",") + "\r\n";
}

/** A safe download name: letters, digits, dash and dot only, dated. */
export function csvFilename(base: string, now = new Date()): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "") || "export";
  return `opstrack-${clean}-${now.toISOString().slice(0, 10)}.csv`;
}

/**
 * A streamed CSV download. `rows` is pulled batch by batch as the client
 * reads, and stops at `CSV_EXPORT_MAX_ROWS`. A UTF-8 BOM keeps ₦ and accented
 * names intact when the file is opened in Excel.
 */
export function csvStreamResponse(filename: string, header: readonly string[], rows: AsyncIterable<readonly unknown[]>): Response {
  const encoder = new TextEncoder();
  const iterator = rows[Symbol.asyncIterator]();
  // The stream is read after the handler returns. Pull each batch inside the
  // request's async context so the tenant guard (lib/db/extension.ts) still
  // sees the bound tenant.
  const inRequest = AsyncLocalStorage.snapshot();
  let count = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFF" + csvLine(header)));
    },
    async pull(controller) {
      try {
        const next = await inRequest(() => iterator.next());
        if (next.done || count >= CSV_EXPORT_MAX_ROWS) {
          controller.close();
          await inRequest(async () => iterator.return?.());
          return;
        }
        count++;
        controller.enqueue(encoder.encode(csvLine(next.value)));
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      await inRequest(async () => iterator.return?.());
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
