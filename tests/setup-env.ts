// Minimal env so modules importing lib/env.ts can load in unit tests.
process.env.SKIP_ENV_VALIDATION ??= "1";
process.env.APP_DOMAIN ??= "opstrack.test";
process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.CRON_SECRET ??= "test-cron-secret-0123456789abcdef";
process.env.OTP_PEPPER ??= "test-pepper-0123456789abcdef";
process.env.RATE_LIMIT_ENABLED ??= "false";
