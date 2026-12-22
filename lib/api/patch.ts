/**
 * zod 4 applies `.default()` inside `.partial()`/`.optional()`, so a parsed
 * PATCH body contains every defaulted field even when the client sent only
 * one. Keep just the keys present in the raw JSON (recursing into plain
 * objects) so a partial update never resets unrelated settings.
 */
export function pickSent<T>(parsed: T, raw: unknown): Partial<T> {
  if (!isPlainObject(parsed) || !isPlainObject(raw)) return parsed as Partial<T>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (!(k in raw)) continue;
    const r = (raw as Record<string, unknown>)[k];
    out[k] = isPlainObject(v) && isPlainObject(r) ? pickSent(v, r) : v;
  }
  return out as Partial<T>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
}
