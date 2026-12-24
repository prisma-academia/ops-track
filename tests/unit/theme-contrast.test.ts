import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * UX-001: every text pair in every theme meets WCAG AA (4.5:1), read straight
 * from app/globals.css so a token change can't quietly break contrast.
 */
const css = readFileSync("app/globals.css", "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

/** oklch(L C H) → linear sRGB → relative luminance. Alpha is not allowed in text pairs. */
function luminance(value: string): number {
  const m = value.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!m) throw new Error(`not a plain oklch colour: ${value}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
  const a = C * Math.cos(H), b = C * Math.sin(H);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const r = clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}
const ratio = (x: string, y: string) => {
  const [a, b] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (a + 0.05) / (b + 0.05);
};

const PAIRS: Array<[string, string]> = [
  ["foreground", "background"], ["card-foreground", "card"], ["popover-foreground", "popover"],
  ["muted-foreground", "background"], ["muted-foreground", "card"],
  ["primary-foreground", "primary"], ["secondary-foreground", "secondary"], ["accent-foreground", "accent"],
  ["destructive-foreground", "destructive"], ["warning-foreground", "warning"],
  ["success-foreground", "success"], ["info-foreground", "info"], ["neutral-foreground", "neutral"],
  ["success-soft-foreground", "success-soft"], ["warning-soft-foreground", "warning-soft"],
  ["destructive-soft-foreground", "destructive-soft"], ["info-soft-foreground", "info-soft"], ["neutral-soft-foreground", "neutral-soft"],
  ["sidebar-foreground", "sidebar"], ["sidebar-primary-foreground", "sidebar-primary"],
  ["link", "background"], ["link", "card"],
];

describe("UX-001 theme contrast", () => {
  const root = block(":root");
  const themes = { light: root, dark: { ...root, ...block(".dark") }, field: { ...root, ...block(".field") } };
  for (const [name, tokens] of Object.entries(themes)) {
    it(`${name}: every text pair is at least 4.5:1`, () => {
      const failures = PAIRS.filter(([fg, bg]) => ratio(tokens[fg], tokens[bg]) < 4.5).map(([fg, bg]) => `${fg} on ${bg}: ${ratio(tokens[fg], tokens[bg]).toFixed(2)}`);
      expect(failures).toEqual([]);
    });
  }
  it("field: body text is at least 7:1 (AAA) for sunlight", () => {
    const f = themes.field;
    expect(ratio(f.foreground, f.background)).toBeGreaterThanOrEqual(7);
    expect(ratio(f["muted-foreground"], f.background)).toBeGreaterThanOrEqual(7);
  });
});
