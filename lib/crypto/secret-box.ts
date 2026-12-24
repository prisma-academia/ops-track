import crypto from "node:crypto";

/**
 * ID-005: AES-256-GCM for small secrets at rest (TOTP seeds).
 * Key: SECRETS_ENCRYPTION_KEY when set; otherwise derived from OTP_PEPPER with
 * HKDF so MFA works on deployments that have not set the dedicated key yet.
 * Rotating whichever key is in use makes stored seeds unreadable: staff then
 * re-enrol (todov1/25). Format: v1.<iv>.<tag>.<ciphertext>, base64url.
 */
function key(): Buffer {
  const dedicated = process.env.SECRETS_ENCRYPTION_KEY;
  if (dedicated && dedicated.length >= 32) return crypto.createHash("sha256").update(dedicated).digest();
  const pepper = process.env.OTP_PEPPER;
  if (!pepper) throw new Error("SECRETS_ENCRYPTION_KEY or OTP_PEPPER must be set to store secrets.");
  return Buffer.from(crypto.hkdfSync("sha256", pepper, "opstrack", "secret-box:v1", 32));
}

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function open(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable sealed secret.");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}
