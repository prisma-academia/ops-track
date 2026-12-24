/**
 * UX-002 DataTable v2: table state lives in the URL (`?page=2&size=50&sort=name&dir=asc&q=abc`)
 * so a view can be shared, bookmarked and reloaded, and the server page reads
 * the same state it renders. Pure: used by server pages and the client table.
 */
export type SortDir = "asc" | "desc";

export type TableState = {
  page: number;
  pageSize: number;
  sort: string | null;
  dir: SortDir;
  q: string;
};

export type TableStateOptions = {
  /** Column keys the server can sort by; anything else in the URL is ignored. */
  sortable: readonly string[];
  defaultSort?: string | null;
  defaultDir?: SortDir;
  pageSizes?: readonly number[];
  defaultPageSize?: number;
};

export const PAGE_SIZES = [10, 25, 50, 100] as const;

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

function read(params: ParamSource, key: string): string | undefined {
  if (params instanceof URLSearchParams) return params.get(key) ?? undefined;
  const v = params[key];
  return Array.isArray(v) ? v[0] : v;
}

export function parseTableState(params: ParamSource, opts: TableStateOptions): TableState {
  const sizes = opts.pageSizes ?? PAGE_SIZES;
  const defaultSize = opts.defaultPageSize ?? 25;
  const size = Number(read(params, "size"));
  const page = Math.floor(Number(read(params, "page")));
  const sortRaw = read(params, "sort");
  const sort = sortRaw && opts.sortable.includes(sortRaw) ? sortRaw : (opts.defaultSort ?? null);
  const dirRaw = read(params, "dir");
  const dir: SortDir = dirRaw === "asc" || dirRaw === "desc" ? dirRaw : (opts.defaultDir ?? "asc");
  return {
    page: Number.isFinite(page) && page >= 1 ? page : 1,
    pageSize: sizes.includes(size) ? size : defaultSize,
    sort,
    dir,
    q: (read(params, "q") ?? "").trim().slice(0, 100),
  };
}

/** Prisma-style skip/take for the state. */
export function pageWindow(state: TableState): { skip: number; take: number } {
  return { skip: (state.page - 1) * state.pageSize, take: state.pageSize };
}

/** Clicking a header: a new column sorts ascending; the same column flips. */
export function nextSort(state: Pick<TableState, "sort" | "dir">, key: string): { sort: string; dir: SortDir } {
  if (state.sort !== key) return { sort: key, dir: "asc" };
  return { sort: key, dir: state.dir === "asc" ? "desc" : "asc" };
}

/**
 * The query string after a change. Changing sort, search or page size goes
 * back to page 1; other params (filters) are kept.
 */
export function tableQuery(current: URLSearchParams | string, patch: Partial<TableState>): string {
  const p = new URLSearchParams(typeof current === "string" ? current : current.toString());
  const resetsPage = "sort" in patch || "dir" in patch || "q" in patch || "pageSize" in patch;
  const set = (k: string, v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? p.delete(k) : p.set(k, String(v)));
  if ("sort" in patch) set("sort", patch.sort);
  if ("dir" in patch) set("dir", patch.dir);
  if ("q" in patch) set("q", patch.q?.trim());
  if ("pageSize" in patch) set("size", patch.pageSize);
  if ("page" in patch) set("page", patch.page && patch.page > 1 ? patch.page : null);
  else if (resetsPage) p.delete("page");
  const s = p.toString();
  return s ? `?${s}` : "?";
}

/** `aria-sort` for a column header. */
export function ariaSort(state: Pick<TableState, "sort" | "dir">, key: string): "ascending" | "descending" | "none" {
  if (state.sort !== key) return "none";
  return state.dir === "asc" ? "ascending" : "descending";
}
