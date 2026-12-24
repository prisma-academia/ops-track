/**
 * FIN-007 (US-4.3): rule matching of bank statement lines to what the books
 * expect to reach the bank. Pure: the service gathers the candidates.
 *
 *   amount   exact (±₦0.01) or, for POS settlements, short by the card fee
 *            (up to 0.5 %, at most ₦1,000 per settlement by default)
 *   date     inside the candidate's window (a lodgement shows the same day
 *            or a few days later; POS money lands T+lag, weekends included)
 *   text     the candidate's reference, a client's transfer code or an
 *            invoice number appearing in the narration or reference
 *
 * Money out (a negative line) is matched only to PAYMENT_OUT candidates: a
 * supplier, transporter or expense payment from this account, or an owner
 * drawing from it. These are already in the books, so a match only
 * reconciles the line.
 *
 * Confidence is 0–100. A suggestion is only offered when the amount fits and
 * the date is in the window, except a client transfer code or invoice number,
 * which identifies the payer whatever the amount.
 */

export type MatchKind = "LODGEMENT" | "POS_SETTLEMENT" | "TRANSFER" | "CLIENT_PAYMENT" | "PAYMENT_OUT";

export type MatchCandidate = {
  kind: MatchKind;
  /** CashMovement | PosSettlement | SalesPayment | Client | ClientInvoice | Transaction | Journal (owner drawing) */
  targetType: string;
  targetId: string;
  /** Expected amount (null for a client payment: any amount is accepted). */
  amount: number | null;
  /** YYYY-MM-DD the money was taken or sent. */
  date: string | null;
  /** Days after `date` the bank credit may show: [earliest, latest]; ideal is earliest. */
  window: [number, number];
  /** Text that, found in the narration, identifies this candidate. */
  tokens: string[];
  label: string;
  detail?: Record<string, unknown>;
  /** POS: the acquirer keeps a fee, so the credit can be a little less. */
  feeTolerance?: { rate: number; cap: number };
};

export type StatementLineForMatch = { amount: number; valueDate: string; description: string; reference: string | null };

export type MatchSuggestion = MatchCandidate & { confidence: number; reasons: string[]; difference: number };

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
/** Letters and digits only, upper case: banks drop dashes and spaces from narrations. */
export const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const DEFAULT_POS_FEE = { rate: 0.005, cap: 1000 } as const;
/** Applied without a second look by "apply confident matches". The default; the console setting bankMatchThreshold (Settings → Compliance) is passed in. */
export const AUTO_MATCH_CONFIDENCE = 90;

export function scoreCandidate(line: StatementLineForMatch, c: MatchCandidate): MatchSuggestion | null {
  // Money in matches what should reach the bank; money out only what was paid from it.
  const outgoing = c.kind === "PAYMENT_OUT";
  const amount = outgoing ? -line.amount : line.amount;
  if (!(amount > 0)) return null;
  const text = squash(`${line.description} ${line.reference ?? ""}`);
  const tokenHit = c.tokens.map(squash).some((t) => t.length >= 4 && text.includes(t));
  const reasons: string[] = [];
  let score = 0;
  let difference = 0;

  if (c.kind === "CLIENT_PAYMENT") {
    if (!tokenHit) return null;
    reasons.push("Narration quotes the client's code or invoice number");
    score = 85;
    if (c.amount !== null && Math.abs(line.amount - c.amount) < 0.01) {
      score += 10;
      reasons.push("Amount equals the invoice balance");
    }
    return { ...c, confidence: Math.min(100, score), reasons, difference: c.amount === null ? 0 : round2(line.amount - c.amount) };
  }

  if (c.amount === null || c.date === null) return null;
  difference = round2(amount - c.amount);
  if (Math.abs(difference) < 0.01) {
    score += 55;
    reasons.push("Same amount");
  } else if (c.feeTolerance && difference < 0 && -difference <= Math.min(c.amount * c.feeTolerance.rate, c.feeTolerance.cap) + 0.005) {
    score += 40;
    reasons.push(`₦${(-difference).toLocaleString("en-NG", { minimumFractionDigits: 2 })} less (card fee)`);
  } else {
    return null;
  }

  const lag = daysBetween(c.date, line.valueDate);
  const [earliest, latest] = c.window;
  if (lag < earliest || lag > latest) return null;
  if (lag === earliest) {
    score += 30;
    reasons.push(lag === 0 ? "Same day" : `${lag} day${lag === 1 ? "" : "s"} later, as expected`);
  } else {
    score += 30 - Math.min(20, (lag - earliest) * 7);
    reasons.push(`${lag} day${lag === 1 ? "" : "s"} later`);
  }
  if (tokenHit) {
    score += 15;
    reasons.push("Reference found in the narration");
  }
  return { ...c, confidence: Math.max(1, Math.min(100, score)), reasons, difference };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Suggestions for one line, best first. Ties keep candidate order. */
export function suggestMatches(line: StatementLineForMatch, candidates: readonly MatchCandidate[], limit = 5): MatchSuggestion[] {
  return candidates
    .map((c) => scoreCandidate(line, c))
    .filter((s): s is MatchSuggestion => s !== null)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, limit);
}

/**
 * Lines that can be matched without a person choosing: the best suggestion is
 * confident and clearly ahead of the next one, and no other line wants the
 * same target more. Returns line id → suggestion.
 */
export function confidentMatches(lines: readonly (StatementLineForMatch & { id: string })[], candidates: readonly MatchCandidate[], threshold: number = AUTO_MATCH_CONFIDENCE): Map<string, MatchSuggestion> {
  const best = new Map<string, MatchSuggestion>();
  for (const line of lines) {
    const [top, next] = suggestMatches(line, candidates, 2);
    if (!top || top.confidence < threshold) continue;
    if (next && next.confidence >= top.confidence - 15) continue;
    best.set(line.id, top);
  }
  // One target, one line: drop targets two lines both claim (a person decides).
  const claims = new Map<string, number>();
  for (const s of best.values()) {
    if (s.kind === "CLIENT_PAYMENT") continue; // a client can pay many times
    const key = `${s.targetType}:${s.targetId}`;
    claims.set(key, (claims.get(key) ?? 0) + 1);
  }
  for (const [id, s] of best) {
    if (s.kind !== "CLIENT_PAYMENT" && (claims.get(`${s.targetType}:${s.targetId}`) ?? 0) > 1) best.delete(id);
  }
  return best;
}
