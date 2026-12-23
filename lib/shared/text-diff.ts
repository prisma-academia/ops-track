/**
 * CON-007: a small line diff for comparing template versions in the console.
 * Longest common subsequence over lines; templates are short (a few KB), so
 * the O(n·m) table is fine. Pure, shared by the console and tests.
 */
export type DiffOp = { kind: "same" | "added" | "removed"; text: string };

const MAX_LINES = 400;

export function diffLines(before: string | null | undefined, after: string | null | undefined): DiffOp[] {
  const a = (before ?? "").split(/\r?\n/).slice(0, MAX_LINES);
  const b = (after ?? "").split(/\r?\n/).slice(0, MAX_LINES);
  if (before == null || before === "") a.length = 0;
  if (after == null || after === "") b.length = 0;
  const n = a.length;
  const m = b.length;
  // lcs[i][j] = common length of a[i..] and b[j..]
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const out: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ kind: "removed", text: a[i++] });
    } else {
      out.push({ kind: "added", text: b[j++] });
    }
  }
  while (i < n) out.push({ kind: "removed", text: a[i++] });
  while (j < m) out.push({ kind: "added", text: b[j++] });
  return out;
}

export const hasChanges = (ops: DiffOp[]) => ops.some((o) => o.kind !== "same");
