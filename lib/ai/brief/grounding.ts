/**
 * AI rule 2 ("grounded numbers only"), enforced in code: every number in the
 * narrative must appear in the facts. A narrative that fails is discarded and
 * the template brief is used instead.
 */
const NUM = /\d[\d,]*(?:\.\d+)?/g;
const norm = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "");

export function allowedNumbers(facts: unknown): Set<string> {
  const text = JSON.stringify(facts);
  return new Set((text.match(NUM) ?? []).map(norm));
}

export function ungroundedNumbers(narrative: { headline: string; highlights: string[]; watchouts: string[]; actions: string[] }, facts: unknown): string[] {
  const allowed = allowedNumbers(facts);
  // "7-day average" is fixed vocabulary from the facts' own field (vsSevenDayAverage), not a figure.
  const text = [narrative.headline, ...narrative.highlights, ...narrative.watchouts, ...narrative.actions].join("\n").replace(/\b7-day\b/gi, "seven-day");
  const found = (text.match(NUM) ?? []).map(norm);
  // Small ordinals/counts like "3 stations" must still come from facts; only "1" (as in "1 day") is tolerated.
  return [...new Set(found.filter((n) => !allowed.has(n) && n !== "1"))];
}
