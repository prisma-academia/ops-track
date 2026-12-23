/**
 * SEC-017: e-mail HTML that is escaped by construction.
 *
 * Every value placed into an `html\`...\`` template is escaped unless it is
 * itself a `SafeHtml` (the result of another `html\`\`` or a helper below).
 * There is no way to pass a raw string through, so a tenant name, a demo
 * request field or a broadcast body can never add markup or links to an
 * e-mail. Links go through `safeHref` (https only in production; nothing but
 * http(s) and mailto anywhere), colours through `safeColor` (hex only).
 *
 * Plain functions, no React: e-mail is rendered in route handlers (React
 * Server Components cannot use `react-dom/server`) and in the worker bundle.
 */

const SAFE = Symbol("SafeHtml");

export type SafeHtml = { readonly [SAFE]: true; readonly value: string; toString(): string };

type Part = SafeHtml | string | number | null | undefined | false | readonly Part[];

function wrap(value: string): SafeHtml {
  return { [SAFE]: true, value, toString: () => value };
}

declare const EMAIL_DOCUMENT: unique symbol;
/**
 * SEC-017: a finished e-mail document. Only `emailDocument()` makes one, and
 * `sendEmail` accepts nothing else, so a hand-built HTML string can't reach
 * an inbox: the type check refuses it.
 */
export type EmailDocument = string & { readonly [EMAIL_DOCUMENT]: true };

export function emailDocument(doc: SafeHtml): EmailDocument {
  return doc.value as EmailDocument;
}

export function isSafeHtml(v: unknown): v is SafeHtml {
  return typeof v === "object" && v !== null && (v as { [SAFE]?: boolean })[SAFE] === true;
}

export function escapeText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function render(part: Part): string {
  if (part === null || part === undefined || part === false) return "";
  if (Array.isArray(part)) return part.map(render).join("");
  if (isSafeHtml(part)) return part.value;
  return escapeText(String(part));
}

/** Tagged template: the literal parts are trusted markup, every value is escaped. */
export function html(strings: TemplateStringsArray, ...values: Part[]): SafeHtml {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return wrap(out);
}

/** Join pieces (already safe or escaped here). */
export function join(parts: readonly Part[], sep = ""): SafeHtml {
  return wrap(parts.map(render).join(escapeText(sep)));
}

const isProd = () => process.env.NODE_ENV === "production";

/**
 * A link target an e-mail may carry: https (http only outside production,
 * for local hosts) or mailto. Anything else (javascript:, data:, relative
 * paths, protocol-relative) becomes "#", so a bad value never ships a live link.
 */
export function safeHref(raw: string | null | undefined): string {
  const v = (raw ?? "").trim();
  if (/^mailto:[^\s<>"']+$/i.test(v)) return v;
  if (!URL.canParse(v)) return "#";
  const u = new URL(v);
  if (u.protocol === "https:") return u.toString();
  if (u.protocol === "http:" && !isProd()) return u.toString();
  return "#";
}

/** A CSS colour from settings: #rgb or #rrggbb only, else the fallback. */
export function safeColor(raw: string | null | undefined, fallback: string): string {
  const v = (raw ?? "").trim();
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : fallback;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/**
 * Plain text to paragraphs: escaped, blank-line or newline separated, with
 * http(s) links made clickable (only those `safeHref` accepts).
 */
export function textToParagraphs(text: string, style: string): SafeHtml {
  const paras = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  return join(
    paras.map((p) => {
      const pieces: Part[] = [];
      let at = 0;
      for (const m of p.matchAll(URL_RE)) {
        const start = m.index ?? 0;
        pieces.push(p.slice(at, start));
        const href = safeHref(m[0]);
        pieces.push(href === "#" ? m[0] : html`<a href="${href}" style="word-break:break-all;">${m[0]}</a>`);
        at = start + m[0].length;
      }
      pieces.push(p.slice(at));
      return html`<p style="${style}">${pieces}</p>`;
    }),
  );
}

/** The text/plain alternative of a rendered e-mail. */
export function htmlToText(markup: string): string {
  return markup
    .replace(/<(script|style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\s[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, "").trim();
      return text && text !== href ? `${text} (${href})` : href;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h1|h2|h3|tr|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
