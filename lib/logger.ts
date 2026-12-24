import pino from "pino";
import { env, isProd } from "./env";

/**
 * OPS-011: structured JSON logs (collected from container stdout). Secrets
 * and personal data are redacted wherever they appear in logged objects.
 */
export const REDACT_PATHS = [
  "password",
  "*.password",
  "newPassword",
  "*.newPassword",
  "passwordHash",
  "*.passwordHash",
  "token",
  "*.token",
  "otp",
  "*.otp",
  // not "code": error codes (P2002, ECONNREFUSED) must stay visible
  "otpCode",
  "*.otpCode",
  "secret",
  "*.secret",
  "apiKey",
  "*.apiKey",
  "authorization",
  "*.authorization",
  "cookie",
  "*.cookie",
  "headers.authorization",
  "headers.cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "*.headers.authorization",
  "*.headers.cookie",
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (isProd ? "info" : "debug"),
  base: {
    env: env.NODE_ENV,
    service: process.env.SERVICE_NAME || "opstrack-web",
    deploymentId: process.env.NEXT_DEPLOYMENT_ID || process.env.DEPLOYMENT_ID || undefined,
  },
  redact: { paths: REDACT_PATHS, censor: "[redacted]" },
  ...(isProd
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:HH:MM:ss" },
        },
      }),
});
