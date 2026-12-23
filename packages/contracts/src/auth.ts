import { z } from "zod";

/**
 * ARCH-011: sign-in, refresh and kiosk contracts the mobile apps call
 * (`/api/v1/auth/*`). Request schemas are the ones the web routes parse with;
 * response schemas describe what the app may rely on (extra fields can appear).
 */

export const DEVICE_PLATFORMS = ["IOS", "ANDROID", "WEB", "OTHER"] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/** ID-003: the app install signing in. With it, sign-in also returns a refresh token. */
export const DeviceInput = z.object({
  installId: z.string().trim().min(8).max(100),
  name: z.string().trim().max(100).optional(),
  platform: z.enum(DEVICE_PLATFORMS).optional(),
  appVersion: z.string().trim().max(40).optional(),
  pushToken: z.string().trim().max(400).optional(),
});
export type DeviceInfo = z.infer<typeof DeviceInput>;

/** `POST /api/v1/auth/login` (the workspace comes from the host or `x-tenant-slug`). */
export const LoginBody = z.object({
  // SEC-013: one canonical form, so lockout counters cannot be split by case/whitespace.
  email: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.email()),
  password: z.string().min(1),
  surface: z.enum(["tenant_admin", "tenant_client"]).optional(),
  device: DeviceInput.optional(),
});
export type LoginBody = z.infer<typeof LoginBody>;

/** What a staff sign-in returns that the app uses. Refresh fields are present only when `device` was sent. */
export const LoginResponse = z.looseObject({
  mustChangePassword: z.boolean(),
  token: z.string(),
  refreshToken: z.string().optional(),
  refreshExpiresAt: z.iso.datetime().optional(),
  deviceId: z.string().optional(),
  user: z.looseObject({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    permissions: z.array(z.string()),
  }),
});
export type LoginResponse = z.infer<typeof LoginResponse>;

/** `POST /api/v1/auth/refresh`: a refresh token is single use; a spent one presented again revokes the device. */
export const RefreshBody = z.object({ refreshToken: z.string().min(20).max(200) });
export type RefreshBody = z.infer<typeof RefreshBody>;

export const RefreshResponse = z.object({
  token: z.string().describe("New session token (bearer)."),
  expiresAt: z.iso.datetime(),
  refreshToken: z.string().describe("The next refresh token; the one sent is now spent."),
  refreshExpiresAt: z.iso.datetime(),
  deviceId: z.string(),
});
export type RefreshResponse = z.infer<typeof RefreshResponse>;

/** ID-004: `POST /api/v1/auth/kiosk/switch` (kiosk key in `x-kiosk-key`). */
export const KioskSwitchBody = z.object({ userId: z.string().min(1).max(100), pin: z.string().min(1).max(12) });
export type KioskSwitchBody = z.infer<typeof KioskSwitchBody>;

/** ID-004: `POST /api/v1/auth/kiosk/device`: the kiosk reports a new push token or app version. */
export const KioskDeviceBody = z.object({
  pushToken: z.string().trim().min(1).max(400).nullable().optional(),
  appVersion: z.string().trim().max(40).optional(),
  platform: z.enum(DEVICE_PLATFORMS).optional(),
});
export type KioskDeviceBody = z.infer<typeof KioskDeviceBody>;
