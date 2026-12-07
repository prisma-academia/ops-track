import { z } from "zod";

export const payrollSettingsSchema = z.object({
  frequency: z.enum(["MONTHLY", "BIWEEKLY", "WEEKLY"]).default("MONTHLY"),
  /** Day of month (1–28) when payroll is due (monthly). */
  payDayOfMonth: z.number().int().min(1).max(28).default(25),
  /** 0 = Sunday … 6 = Saturday (weekly / biweekly anchor). */
  payWeekday: z.number().int().min(0).max(6).default(5),
  defaultPaymentMethod: z
    .enum(["CASH", "POS", "BANK_TRANSFER", "CHEQUE", "DEPOSIT"])
    .default("BANK_TRANSFER"),
  who: z.enum(["ALL_STATION_STAFF", "SELECTED_USERS"]).default("ALL_STATION_STAFF"),
  includedUserIds: z.array(z.string()).default([]),
});

export type PayrollSettings = z.infer<typeof payrollSettingsSchema>;

export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = payrollSettingsSchema.parse({});

export function parsePayrollSettings(json: unknown): PayrollSettings {
  const root = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const payroll = root.payroll;
  const result = payrollSettingsSchema.safeParse(payroll ?? {});
  return result.success ? result.data : DEFAULT_PAYROLL_SETTINGS;
}

export function mergePayrollIntoSettingsJson(
  settingsJson: unknown,
  payroll: PayrollSettings,
): object {
  const root =
    settingsJson && typeof settingsJson === "object"
      ? { ...(settingsJson as Record<string, unknown>) }
      : {};
  return { ...root, payroll };
}