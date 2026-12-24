import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.url(),
  APP_DOMAIN: z.string().min(1),
  SESSION_SECRET: z.string().min(16),
  OTP_PEPPER: z.string().min(8),
  PLATFORM_ADMIN_EMAIL: z.email(),
  PLATFORM_ADMIN_PASSWORD: z.string().min(12),
  CRON_SECRET: z.string().min(16).optional(),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().min(1),
  SMTP_PASS: z.string().min(1),
  SMTP_FROM: z.string().min(1),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  // Rate limiting (OPS-010): Redis when REDIS_URL is set, else in-memory per instance.
  RATE_LIMIT_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  // Object storage (S3 / S3-compatible, e.g. MinIO) for tenant branding assets.
  // For MinIO/self-hosted: set S3_ENDPOINT (e.g. http://localhost:9000).
  // S3_REGION is optional when S3_ENDPOINT is set (defaults to us-east-1).
  S3_REGION: z.string().min(1).optional(),
  S3_BUCKET: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(8).optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
  GOOGLE_DRIVE_FOLDER_ID: z.string().optional(),
  GOOGLE_CREDENTIALS_JSON: z.string().optional(),
  S3_ENDPOINT: z.url().optional(),
  /** Public S3/MinIO URL used for short-lived signed read links (must match what browsers/mobile can reach). */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
  S3_PUBLIC_BASE_URL: z.url().optional(),
  /** D-65: bucket for personal documents (KYC). No public access; read through signed links. Falls back to S3_BUCKET. */
  S3_PRIVATE_BUCKET: z.string().min(1).optional(),
  // Path-style addressing (bucket in path, not subdomain). Required by MinIO
  // and most self-hosted gateways. Defaults to true whenever S3_ENDPOINT is set.
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => (v == null ? undefined : v !== "false")),
  // Cloudinary: no longer written to (OPS-009); kept optional so old deployments still start. Remove after the storage backfill.
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  // --- Hosts (todov1/22). Optional: default to admin./app./api. under APP_DOMAIN.
  PLATFORM_HOST: z.string().min(1).optional(),
  ACCOUNT_HOST: z.string().min(1).optional(),
  API_HOST: z.string().min(1).optional(),
  /** Canonical public origin of the account hub, e.g. https://app.opstrack.ng */
  APP_URL: z.url().optional(),
  /** Number of trusted reverse-proxy hops in front of the app (SEC-018). Traefik = 1. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // --- Redis (ioredis). QUEUE_REDIS_URL lets BullMQ use a dedicated instance (D-07).
  REDIS_URL: z.string().min(1).optional(),
  QUEUE_REDIS_URL: z.string().min(1).optional(),
  REDIS_KEY_PREFIX: z.string().min(1).default("opstrack:"),
  // --- Yusr payments (todov1/23)
  YUSR_SECRET_KEY: z.string().min(8).optional(),
  YUSR_WEBHOOK_SECRET: z.string().min(8).optional(),
  YUSR_SETTLEMENT_ACCOUNT: z.string().min(4).optional(),
  YUSR_API_BASE: z.url().default("https://api.yusr.ng"),
  /** 32-byte key (hex or base64) for encrypting per-tenant provider secrets. */
  SECRETS_ENCRYPTION_KEY: z.string().min(32).optional(),
  // --- Billing defaults (D-04)
  BILLING_TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(7),
  BILLING_VAT_BPS: z.coerce.number().int().min(0).max(10000).default(750),
  /** CON-004: the seller block on platform invoice PDFs (legal name, one-line address, TIN, billing e-mail). */
  // R2-5: .env.example leaves it blank; blank means the default, not a startup error.
  BILLING_SELLER_NAME: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().min(1).default("OpsTrack")),
  BILLING_SELLER_ADDRESS: z.string().optional(),
  BILLING_SELLER_TIN: z.string().optional(),
  BILLING_SELLER_EMAIL: z.string().optional(),
  // --- Observability / alerts (shared services on the VPS)
  SENTRY_DSN: z.string().optional(),
  NTFY_URL: z.url().optional(),
  NTFY_TOPIC: z.string().optional(),
  NTFY_TOKEN: z.string().optional(),
  // --- Backups (OPS-008). Dokploy writes the database backups; the worker only
  // lists the bucket to check the newest one is recent. Use a read-only key.
  // Endpoint/region/keys fall back to the S3_* values when unset.
  BACKUP_S3_BUCKET: z.string().min(1).optional(),
  /** Folder the backups are written under, e.g. "opstrack/production/". */
  BACKUP_S3_PREFIX: z.string().default(""),
  BACKUP_S3_ENDPOINT: z.url().optional(),
  BACKUP_S3_REGION: z.string().min(1).optional(),
  BACKUP_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /**
   * OPS-008 (`15` §12 row 4): folder of Dokploy's own self-backup (its
   * database and /etc/dokploy) in the same bucket. When set, the worker checks
   * it is fresh too (`dokploy-backup-freshness`).
   */
  BACKUP_DOKPLOY_S3_PREFIX: z.string().min(1).optional(),
  /** Alert when the newest backup is older than this (`15` §12: 26 h for a daily backup). */
  BACKUP_MAX_AGE_HOURS: z.coerce.number().positive().max(24 * 30).default(26),
  /** A backup smaller than this is treated as broken (an empty or failed dump). */
  BACKUP_MIN_BYTES: z.coerce.number().int().min(0).default(1024),
  /**
   * OPS-008: a scratch database a backup was restored into for a drill. Set it
   * on the worker only while a drill runs; the restore-drill-check job then
   * compares it (migrations, key row counts) with the live database. Read only.
   */
  RESTORE_DRILL_DATABASE_URL: z.string().min(1).optional(),
  /** Deployment id (git sha) for skew protection and log correlation. */
  DEPLOYMENT_ID: z.string().optional(),
  NEXT_PUBLIC_S3_DOMAIN: z.string().optional(),
  /** PLAT-004: store listings for the mobile app (landing page buttons show "Coming soon" until set). */
  NEXT_PUBLIC_APP_STORE_URL: z.url().optional().or(z.literal("")),
  NEXT_PUBLIC_PLAY_STORE_URL: z.url().optional().or(z.literal("")),
  // i18n
  DEFAULT_LOCALE: z.string().min(2).default("en"),
  SUPPORTED_LOCALES: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? "en")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
});

/**
 * SKIP_ENV_VALIDATION=1 is for image builds (`next build` imports server
 * modules but must not need runtime secrets) and unit tests. Runtime
 * containers must never set it.
 */
const skipValidation =
  process.env.SKIP_ENV_VALIDATION === "1" || process.env.SKIP_ENV_VALIDATION === "true";

/** Field-by-field parse: keeps defaults/transforms, drops only invalid or missing required values. */
function lenientParse(): ReturnType<typeof schema.safeParse> {
  const data: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const r = (field as z.ZodType).safeParse(process.env[key]);
    if (r.success) data[key] = r.data;
  }
  return { success: true, data } as ReturnType<typeof schema.safeParse>;
}

const parsed = skipValidation ? lenientParse() : schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
    .join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

export const env = parsed.data;

export const isProd = env.NODE_ENV === "production";

export function apexHostname(): string {
  return env.APP_DOMAIN.split(":")[0];
}
