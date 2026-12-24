/**
 * ARCH-014 sweep: more than one rotated-out webhook secret. Pure.
 *
 * Before, rotating twice inside the overlap window dropped the first old
 * secret at once, so a receiver still on it started failing. Now each
 * rotated-out secret stays valid until its own expiry: the newest one in
 * `previousSecretSealed` / `previousSecretExpiresAt` (as before) and older
 * ones still inside their window in `olderSecrets`, newest first, at most
 * `MAX_OLDER_SECRETS`. Deliveries are signed with every valid secret, so the
 * signature header carries one `v1=` per secret.
 */
export const MAX_OLDER_SECRETS = 3;

export type SealedSecret = { sealed: string; expiresAt: string };

/** Parse the stored JSON (anything malformed is dropped). */
export function parseOlderSecrets(raw: unknown): SealedSecret[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is SealedSecret => !!s && typeof s === "object" && typeof (s as SealedSecret).sealed === "string" && typeof (s as SealedSecret).expiresAt === "string" && !Number.isNaN(Date.parse((s as SealedSecret).expiresAt)),
  );
}

export type Ring = { secretSealed: string; previousSecretSealed: string | null; previousSecretExpiresAt: Date | null; olderSecrets: unknown };

/**
 * The fields to write when `nextSealed` replaces the current secret. The old
 * current secret becomes the previous one until `expiresAt`; a previous one
 * still valid moves into the older list; expired ones are dropped.
 */
export function rotateRing(ring: Ring, nextSealed: string, expiresAt: Date, now: Date) {
  const older = parseOlderSecrets(ring.olderSecrets).filter((s) => new Date(s.expiresAt) > now);
  if (ring.previousSecretSealed && ring.previousSecretExpiresAt && ring.previousSecretExpiresAt > now) {
    older.unshift({ sealed: ring.previousSecretSealed, expiresAt: ring.previousSecretExpiresAt.toISOString() });
  }
  return {
    secretSealed: nextSealed,
    previousSecretSealed: ring.secretSealed,
    previousSecretExpiresAt: expiresAt,
    olderSecrets: older.slice(0, MAX_OLDER_SECRETS),
  };
}

/** Sealed secrets to sign with now: current first, then every rotated-out one still valid. */
export function validSealedSecrets(ring: Ring, now: Date): string[] {
  const out = [ring.secretSealed];
  if (ring.previousSecretSealed && ring.previousSecretExpiresAt && ring.previousSecretExpiresAt > now) out.push(ring.previousSecretSealed);
  for (const s of parseOlderSecrets(ring.olderSecrets)) if (new Date(s.expiresAt) > now) out.push(s.sealed);
  return out;
}
