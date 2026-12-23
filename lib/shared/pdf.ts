import { deflateSync } from "node:zlib";

/**
 * UX-010: a small PDF 1.4 writer for server documents (invoice, waybill,
 * receipt, statement). No dependency and no browser: text in the two
 * built-in Helvetica faces, lines, filled boxes (also used to draw QR codes),
 * A4 pages. Coordinates are in points from the TOP-left corner.
 *
 * Text is WinAnsi (Latin-1): characters outside it are replaced, so money is
 * written "NGN 1,000.00" rather than with the naira sign.
 */
export const A4 = { width: 595.28, height: 841.89 } as const;

type Font = "regular" | "bold";
export type TextOpts = { size?: number; font?: Font; align?: "left" | "right" | "center"; gray?: number };

// Helvetica and Helvetica-Bold advance widths (1/1000 em) for ASCII 32–126, from the standard AFM files.
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

const REPLACE: Record<string, string> = { "\u2013": "-", "\u2014": "-", "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2026": "...", "\u20a6": "NGN ", "\u2212": "-", "\u00a0": " ", "\u2192": "->" };

/** Text as it will be written: Latin-1 only. */
export function pdfSafe(text: string): string {
  let out = "";
  for (const ch of text) {
    if (REPLACE[ch] !== undefined) out += REPLACE[ch];
    else out += ch.charCodeAt(0) <= 0xff ? ch : "?";
  }
  return out;
}

export function textWidth(text: string, size: number, font: Font = "regular"): number {
  const table = font === "bold" ? HELV_B : HELV;
  let w = 0;
  for (const ch of pdfSafe(text)) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? table[c - 32] : 556;
  }
  return (w * size) / 1000;
}

/** Cut text to fit a width, ending with "..." when it was cut. */
export function fitText(text: string, maxWidth: number, size: number, font: Font = "regular"): string {
  const safe = pdfSafe(text);
  if (textWidth(safe, size, font) <= maxWidth) return safe;
  let s = safe;
  while (s.length > 1 && textWidth(`${s}...`, size, font) > maxWidth) s = s.slice(0, -1);
  return `${s}...`;
}

/** Split text into lines no wider than maxWidth (by words). */
export function wrapText(text: string, maxWidth: number, size: number, font: Font = "regular"): string[] {
  const words = pdfSafe(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (textWidth(next, size, font) <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.map((l) => fitText(l, maxWidth, size, font));
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
const num = (n: number) => (Math.round(n * 100) / 100).toString();

export class PdfPage {
  readonly ops: string[] = [];
  constructor(readonly width: number, readonly height: number) {}

  text(x: number, y: number, text: string, opts: TextOpts = {}) {
    const size = opts.size ?? 10;
    const font = opts.font ?? "regular";
    const safe = pdfSafe(text);
    const w = textWidth(safe, size, font);
    const left = opts.align === "right" ? x - w : opts.align === "center" ? x - w / 2 : x;
    const g = opts.gray ?? 0;
    // y is the top of the line box; the baseline sits about 0.8 em below.
    this.ops.push(`BT /${font === "bold" ? "F2" : "F1"} ${num(size)} Tf ${num(g)} g ${num(left)} ${num(this.height - y - size * 0.8)} Td (${esc(safe)}) Tj ET`);
    return w;
  }

  line(x1: number, y1: number, x2: number, y2: number, opts: { width?: number; gray?: number } = {}) {
    this.ops.push(`${num(opts.gray ?? 0.8)} G ${num(opts.width ?? 0.5)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
  }

  rect(x: number, y: number, w: number, h: number, opts: { fill?: number; stroke?: number } = {}) {
    const box = `${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re`;
    if (opts.fill !== undefined && opts.stroke !== undefined) this.ops.push(`${num(opts.fill)} g ${num(opts.stroke)} G 0.5 w ${box} B`);
    else if (opts.stroke !== undefined) this.ops.push(`${num(opts.stroke)} G 0.5 w ${box} S`);
    else this.ops.push(`${num(opts.fill ?? 0)} g ${box} f`);
  }

  /** Draw a square matrix of dark modules (a QR code) at x, y with the given size. */
  matrix(x: number, y: number, size: number, modules: { size: number; get(row: number, col: number): number | boolean }) {
    const cell = size / modules.size;
    const parts: string[] = ["0 g"];
    for (let r = 0; r < modules.size; r++) {
      for (let c = 0; c < modules.size; c++) {
        if (modules.get(r, c)) parts.push(`${num(x + c * cell)} ${num(this.height - y - (r + 1) * cell)} ${num(cell + 0.02)} ${num(cell + 0.02)} re`);
      }
    }
    parts.push("f");
    this.ops.push(parts.join("\n"));
  }
}

export class PdfDoc {
  readonly pages: PdfPage[] = [];
  constructor(readonly info: { title: string; author?: string; subject?: string } = { title: "Document" }) {}

  addPage(): PdfPage {
    const p = new PdfPage(A4.width, A4.height);
    this.pages.push(p);
    return p;
  }

  toBuffer(now: Date = new Date()): Buffer {
    const objects: Buffer[] = [];
    const add = (body: Buffer | string) => {
      objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
      return objects.length;
    };
    const catalogId = add(""); // filled below
    const pagesId = add("");
    const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const pageIds: number[] = [];
    for (const p of this.pages) {
      const raw = Buffer.from(p.ops.join("\n"), "latin1");
      const data = deflateSync(raw);
      const contentId = add(Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
      pageIds.push(
        add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(p.width)} ${num(p.height)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`),
      );
    }
    objects[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, "latin1");
    objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`, "latin1");
    const d = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const infoStr = (s: string) => `(${esc(pdfSafe(s))})`;
    const infoId = add(`<< /Title ${infoStr(this.info.title)} /Author ${infoStr(this.info.author ?? "OpsTrack")} /Subject ${infoStr(this.info.subject ?? "")} /Producer (OpsTrack) /CreationDate (D:${d}Z) >>`);

    const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
    let offset = chunks[0].length;
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(offset);
      const head = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
      const tail = Buffer.from("\nendobj\n", "latin1");
      chunks.push(head, body, tail);
      offset += head.length + body.length + tail.length;
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
    chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
    return Buffer.concat(chunks);
  }
}
