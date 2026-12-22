/**
 * AI-001: model + price table (first-party USD per million tokens, Dec 2026).
 * Cost is stored in micro-USD: $X per MTok == X micro-USD per token.
 * Unknown models are metered at the default model's prices.
 */
export const DEFAULT_AI_MODEL = "claude-opus-5-5";

type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };
const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
};

export function aiModel(): string {
  return process.env.AI_MODEL || DEFAULT_AI_MODEL;
}

export function costMicros(model: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }): bigint {
  const p = PRICES[model] ?? PRICES[DEFAULT_AI_MODEL];
  const micros = u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite;
  return BigInt(Math.ceil(micros));
}
