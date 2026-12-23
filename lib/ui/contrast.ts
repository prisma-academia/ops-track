/**
 * UX-001: WCAG contrast for hex colours, and the tenant accent token.
 *
 * A tenant picks a `primaryColor` in Settings. We use it only as an accent
 * (the OpsTrack brand stays on platform surfaces), and only with a foreground
 * that reads on it: whichever of navy, white or black gives the most contrast.
 * For text and links on a light surface we darken the colour until it reaches
 * 4.5:1. Pure, so the settings form can preview exactly what the shell does.
 */

export const BRAND_NAVY = "#000e2d";
export const WHITE = "#ffffff";
export const BLACK = "#000000";

const HEX = /^#([0-9a-f]{6})$/i;

export function isHexColour(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG 2.x relative luminance of an sRGB hex colour. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The most readable of navy, white and black on `background`. */
export function accessibleForeground(background: string): { colour: string; ratio: number } {
  return [BRAND_NAVY, WHITE, BLACK]
    .map((colour) => ({ colour, ratio: contrastRatio(colour, background) }))
    .reduce((best, c) => (c.ratio > best.ratio ? c : best));
}

/** Darken `hex` toward black until it reaches `min`:1 on `surface` (white by default). */
export function darkenForText(hex: string, surface = WHITE, min = 4.5): string {
  const base = channels(hex);
  for (let step = 0; step <= 20; step++) {
    const k = 1 - step * 0.05;
    const c = toHex([base[0] * k, base[1] * k, base[2] * k]);
    if (contrastRatio(c, surface) >= min) return c;
  }
  return BLACK;
}

export type AccentTokens = {
  /** Fill colour (the tenant's own). */
  accent: string;
  /** Text and icons on the fill. */
  accentForeground: string;
  /** Contrast of the foreground on the fill. */
  ratio: number;
  /** The colour for text and links on light surfaces (≥ 4.5:1 on white). */
  accentText: string;
};

/**
 * Tokens for a tenant colour, or null when there is nothing to apply: no
 * colour, not a hex colour, or the untouched default (then the brand shows).
 */
export function accentTokens(colour: unknown, defaultColour?: string): AccentTokens | null {
  if (!isHexColour(colour)) return null;
  if (defaultColour && colour.toLowerCase() === defaultColour.toLowerCase()) return null;
  const fg = accessibleForeground(colour);
  return { accent: colour.toLowerCase(), accentForeground: fg.colour, ratio: fg.ratio, accentText: darkenForText(colour) };
}

/**
 * CSS that sets the tenant accent tokens (consumed by `bg-tenant-accent` etc.).
 * Input is validated hex, so it is safe to inline. `html:root` outranks the
 * `:root` / `.dark` blocks in globals.css wherever the tag lands.
 */
export function accentCss(tokens: AccentTokens): string {
  // The text colour is darkened for light surfaces, so dark mode keeps the brand link colour.
  return `html:root{--tenant-accent:${tokens.accent};--tenant-accent-foreground:${tokens.accentForeground};}html:root:not(.dark){--tenant-accent-text:${tokens.accentText};}`;
}
