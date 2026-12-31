/**
 * Owner-controlled page visibility. This only hides pages from the UI; access
 * control stays with permissions.
 */

/** Never hideable: the landing pages, and Settings (where pages are restored). */
const ALWAYS_VISIBLE = ["/admin", "/admin/station", "/admin/settings"];

type NavNode = { href?: string; title: string; children?: NavNode[] };

export type TogglePage = { href: string; title: string; group: string | null };

export function listTogglePages(nav: NavNode[]): TogglePage[] {
  return nav
    .flatMap((node): TogglePage[] =>
      node.children
        ? node.children.map((c) => ({ href: c.href!, title: c.title, group: node.title }))
        : [{ href: node.href!, title: node.title, group: null }],
    )
    .filter((page) => !ALWAYS_VISIBLE.includes(page.href));
}

/** True when `pathname` is a hidden page or sits under one. */
export function isHiddenPath(pathname: string, hidden: string[]): boolean {
  return hidden.some(
    (href) =>
      !ALWAYS_VISIBLE.includes(href) &&
      (pathname === href || pathname.startsWith(`${href}/`)),
  );
}

/** Drop hidden links, and any group left with no links. */
export function filterHiddenNav<T extends NavNode>(nav: T[], hidden: string[]): T[] {
  return nav
    .filter((node) => !node.href || !isHiddenPath(node.href, hidden))
    .map((node) =>
      node.children
        ? { ...node, children: node.children.filter((c) => !isHiddenPath(c.href!, hidden)) }
        : node,
    )
    .filter((node) => !node.children || node.children.length > 0);
}
