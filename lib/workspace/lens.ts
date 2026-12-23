/**
 * UX-003: lens types and the "which lens is this page in" rule. Pure and
 * import-free so the client shell can use it.
 */

export type LensId = "command" | "station" | "fleet" | "finance" | "workspace";

export const LENS_ORDER: readonly LensId[] = ["command", "station", "fleet", "finance", "workspace"];

export type LensNavItem = {
  title: string;
  href?: string;
  icon?: string;
  children?: LensNavItem[];
};

export type LensNav = {
  id: LensId;
  title: string;
  /** Where the lens tab goes: its first visible page. */
  home: string;
  items: LensNavItem[];
};

function hrefPath(href: string): string {
  const q = href.search(/[?#]/);
  return q === -1 ? href : href.slice(0, q);
}

function* hrefs(items: LensNavItem[]): Generator<string> {
  for (const item of items) {
    if (item.href) yield hrefPath(item.href);
    if (item.children) yield* hrefs(item.children);
  }
}

/**
 * The lens a path belongs to: the lens with the longest nav href that is the
 * path or a parent of it (so `/admin/fleet/users` is Workspace, while
 * `/admin/fleet/orders/42` is Fleet). Falls back to `fallback`.
 */
export function lensForPath(pathname: string | null, lenses: LensNav[], fallback: LensId | null = null): LensId | null {
  if (!pathname) return fallback;
  let best: { id: LensId; len: number } | null = null;
  for (const lens of lenses) {
    for (const href of hrefs(lens.items)) {
      const match = pathname === href || pathname.startsWith(`${href}/`);
      if (match && (!best || href.length > best.len)) best = { id: lens.id, len: href.length };
    }
  }
  return best?.id ?? fallback;
}
